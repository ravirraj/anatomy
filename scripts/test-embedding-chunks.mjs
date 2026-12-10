import assert from "node:assert/strict";
import { test, after } from "node:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseRepositoryEnvelope } from "../lib/parser/index.ts";
import { toIr } from "../lib/ir/convert.ts";
import { createChunker } from "../lib/embeddings/chunks.ts";
import { createSourceIndex } from "../lib/semantic/coordinates.ts";
import { readAnalysis } from "../lib/semantic/compatibility.ts";
import { contextId, containerId, declarationId, sourceId } from "../lib/semantic/identity.ts";

const root=mkdtempSync(path.join(tmpdir(),"anatomy-chunks-"));
const scope={organizationId:"org-a",analysisId:"analysis-a",publicationId:"pub-a",repositoryKey:"github:owner/repo",revision:"fixed-revision"};
const sources={"main.ts":`import fs from 'node:fs';\n// outside declarations\nexport class Κλάση {\n  café(){\n    return '${"🙂 implementation ".repeat(200)}';\n  }\n}\nconsole.log('tail');\n`,"empty.ts":"","windows.ts":"// café 🙂\r\nconst x = 1;\r\n// tail\r\n","plain.ts":"// only a comment\n"};
sources["ascii.ts"]="class Parent { method(){ return 1; } }\n";
for(const [file,text]of Object.entries(sources))writeFileSync(path.join(root,file),text);
const envelope=parseRepositoryEnvelope(root,{repositoryKey:scope.repositoryKey,revision:scope.revision});
const file=(name="main.ts",pin=scope)=>({...pin,fileId:name,path:name,contentHash:createHash("sha256").update(sources[name]).digest("hex"),raw:Buffer.from(sources[name]),status:"eligible"});
const run=(name="main.ts",value=envelope,target=64,pin=scope)=>createChunker(pin,value,target).chunk(file(name,pin));
const complete=(result,raw)=>{
  assert.equal(result.ok,true);let cursor=0;
  for(const c of result.chunks){assert.equal(c.extent.startByte,cursor);assert.ok(c.extent.endByte>cursor);cursor=c.extent.endByte;assert.ok(Buffer.byteLength(c.text)<=192);}
  assert.equal(cursor,Buffer.byteLength(raw));assert.equal(result.chunks.map(c=>c.text).join(""),raw);
  assert.equal(new Set(result.chunks.map(c=>c.id)).size,result.chunks.length);
};
after(()=>rmSync(root,{recursive:true,force:true}));
test("deterministic exact-byte coverage, nested declarations and bounded large bodies",()=>{
  const result=run();complete(result,sources["main.ts"]);assert.deepEqual(result,run());
  assert.ok(result.chunks.some(c=>c.type==="source-window"));assert.ok(result.chunks.some(c=>c.type==="declaration-window"));
  assert.ok(result.chunks.some(c=>c.declaration?.name==="café" && c.declaration.scope.includes("Κλάση")));
  assert.ok(result.chunks.at(-1).text.includes("tail"));
});
test("Unicode, byte columns and CRLF are never normalized or confused with UTF-16",()=>{
  const result=run("windows.ts");complete(result,sources["windows.ts"]);
  const header=envelope.semantics.facts.sources.find(s=>s.path==="windows.ts"),index=createSourceIndex(header,file("windows.ts").raw);
  for(const c of result.chunks)index.validate(c.extent);
  assert.equal(Buffer.byteLength("café 🙂"),10);assert.notEqual(Buffer.byteLength("café 🙂"),"café 🙂".length);
});
test("empty files and files without declarations have explicit outcomes",()=>{
  assert.deepEqual(run("empty.ts").chunks,[]);assert.equal(run("empty.ts").empty,true);
  const result=run("plain.ts");complete(result,sources["plain.ts"]);assert.ok(result.chunks.every(c=>c.type==="source-window"));
});
test("raw hash mismatch, file identity, quarantine, skip and tenant/publication mismatch fail closed",()=>{
  const chunker=createChunker(scope,envelope,64),f=file();
  for(const key of ["organizationId","analysisId","publicationId","repositoryKey","revision"])assert.equal(chunker.chunk({...f,[key]:"other"}).code,"scope-mismatch");
  assert.equal(chunker.chunk({...f,path:"MAIN.ts"}).code,"source-integrity");
  assert.equal(chunker.chunk({...f,raw:Buffer.from("bad")}).code,"source-integrity");
  for(const status of ["skipped","quarantined"])assert.equal(chunker.chunk({...f,status}).code,"ineligible");
});
test("occurrence identities isolate tenant/publication while input identities do not imply reusable storage",()=>{
  const a=run(),b=run("main.ts",envelope,64,{...scope,organizationId:"org-b",publicationId:"pub-b"});
  assert.notEqual(a.chunks[0].id,b.chunks[0].id);assert.equal(a.chunks[0].embeddingInputId,b.chunks[0].embeddingInputId);
});
test("canonical legacy IR uses recorded inclusive line extents; missing extents become windows",()=>{
  const ir=toIr(envelope.base);ir.symbols=ir.symbols.filter(s=>s.file==="ascii.ts");assert.ok(!readAnalysis(ir).error,readAnalysis(ir).error?.message);const result=run("ascii.ts",ir);complete(result,sources["ascii.ts"]);
  assert.ok(result.chunks.some(c=>c.provenance.basis==="ir-lines"));
  for(const s of ir.symbols)delete s.endLine;
  const fallback=run("ascii.ts",ir);complete(fallback,sources["ascii.ts"]);assert.ok(fallback.invalidExtents>0);assert.ok(fallback.chunks.every(c=>c.type==="source-window"));
});
test("invalid byte-coordinate agreement degrades extents without dropping implementation bytes",()=>{
  const value=structuredClone(envelope);
  const d=value.semantics.facts.declarations.find(d=>d.name==="Κλάση");
  // Uniform physical-line adjustment remains shape-valid but is inconsistent
  // with actual raw source, which the chunker's SourceIndex independently checks.
  const source=d.origin.sites[0].extent.source;
  const alter=v=>{if(!v||typeof v!=="object")return;if(v.source===source&&typeof v.startByte==="number"){v.start.line+=10;v.end.line+=10;}else for(const child of Object.values(v))if(Array.isArray(child))child.forEach(alter);else alter(child);};
  alter(value.semantics.facts);
  const result=run("main.ts",value);complete(result,sources["main.ts"]);assert.ok(result.invalidExtents>0);
});
test("partial semantics retains unknown regions and excludes unavailable declaration sites",()=>{
  const value=structuredClone(envelope);
  for(const a of value.semantics.facts.assessments){a.semantics="partial";a.capabilities.declarations.status="partial";a.capabilities.declarations.omitted=1;a.capabilities.declarations.reasons=["fixture-partial"];}
  assert.ok(!readAnalysis(value).error,readAnalysis(value).error?.message);const result=run("main.ts",value);complete(result,sources["main.ts"]);
  assert.ok(result.chunks.every(c=>c.provenance.coverage.includes("declarations:partial")));
});
test("future language-neutral semantic records work without parser changes",()=>{
  // Synthetic consumer record, not an additional admitted/implemented parser.
  const value=structuredClone(envelope),raw=Buffer.from("package future\nfunc 未来() { return }\n"),hash=createHash("sha256").update(raw).digest("hex");
  const source={id:sourceId(scope.repositoryKey,"Native.go",hash),path:"Native.go",sha256:hash,bytes:raw.length,generated:false};
  const template=value.base.files.find(f=>f.path==="plain.ts");
  value.base.files.push({...template,path:source.path,hash,bytes:raw.length,lines:2});
  value.base.coverage.files.parsed++;
  value.base.coverage.files.found++;
  const c={repositoryKey:scope.repositoryKey,revision:scope.revision,language:"go",analyzer:{name:"future-fixture",version:"1",factRulesVersion:"1"},toolchain:null,languageVersion:null,target:{os:null,architecture:null},inputManifestHash:"a".repeat(64),dependencyResolutionHash:"b".repeat(64),workspaceSelectionHash:"c".repeat(64),environmentFingerprint:"d".repeat(64),tests:"included",generatedPolicy:"exclude",options:{}};
  c.id=contextId(c);const container={context:c.id,kind:"module",name:"module",nativeKey:"module",parent:null,declaration:null,origin:{kind:"repository",roots:["."]}};container.id=containerId(container);
  const d={context:c.id,container:container.id,owner:null,kind:"function",name:"未来",exported:true,visibility:"public",origin:{kind:"repository",sites:[{extent:createSourceIndex(source,raw).span(0,raw.length),name:null,role:"definition"}]},type:null,signatures:[],documentation:null};d.id=declarationId(d);
  value.semantics={status:"present",facts:{semanticVersion:1,sources:[source],contexts:[c],containers:[container],memberships:[{context:c.id,source:source.id,container:container.id,role:"source"}],declarations:[d],occurrences:[],relations:[],assessments:[],diagnostics:[]}};
  assert.ok(!readAnalysis(value).error,readAnalysis(value).error?.message);
  const result=createChunker(scope,value,64).chunk({...scope,fileId:source.path,path:source.path,contentHash:hash,raw,status:"eligible"});
  complete(result,raw.toString());assert.equal(result.chunks[0].language,"go");assert.equal(result.chunks[0].declaration.name,"未来");
});
test("invalid policies and malformed snapshots reject explicitly",()=>{
  for(const target of [0,NaN,63,2049])assert.throws(()=>createChunker(scope,envelope,target));
  assert.throws(()=>createChunker(scope,{}));
});
