import {createHash} from "node:crypto";
import {createReadStream,constants} from "node:fs";
import {copyFile,mkdir,readFile,writeFile,stat} from "node:fs/promises";
import path from "node:path";
import {codeRankFp32} from "../lib/embeddings/model-manifest.ts";

const [source,output]=process.argv.slice(2);if(!source||!output)throw Error("Provide verified export source and a new distribution directory");
const digest=async file=>{const h=createHash("sha256");for await(const part of createReadStream(file))h.update(part);return h.digest("hex");};
const report=JSON.parse(await readFile(path.join(source,"reference-parity.json"),"utf8"));
if(!report.summary?.passed||report.summary.graphSha256!==codeRankFp32.identity.artifact)throw Error("Matching reference parity evidence required");
for(const f of codeRankFp32.files)if((await stat(path.join(source,f.path))).size!==f.bytes||await digest(path.join(source,f.path))!==f.sha256)throw Error("Model package integrity failure");
await mkdir(path.resolve(output));
for(const f of codeRankFp32.files){const target=path.join(output,f.path);await copyFile(path.join(source,f.path),target,constants.COPYFILE_EXCL);if(await digest(target)!==f.sha256)throw Error("Distribution copy integrity failure");}
await writeFile(path.join(output,"artifact-manifest.json"),JSON.stringify(codeRankFp32,null,2)+"\n");
await writeFile(path.join(output,"parity-summary.json"),JSON.stringify(report.summary,null,2)+"\n");
await writeFile(path.join(output,"SHA256SUMS"),codeRankFp32.files.map(f=>`${f.sha256}  ${f.path}`).join("\n")+"\n");
await writeFile(path.join(output,"README.md"),"---\nlicense: mit\nbase_model: nomic-ai/CodeRankEmbed\n---\n\n# CodeRankEmbed FP32 ONNX — reviewed Anatomy conversion\n\nDerived from official revision 3c4b60807d71f79b43f3c4363786d9493691f8b1. This is not an official upstream ONNX release.\n\nCPU ONNX Runtime 1.23.2, opset 17. int64 inputs: input_ids, attention_mask, token_type_ids. float32 output: embeddings[batch,768], final hidden-state CLS without normalization. Dynamic batch/sequence, supported sequence cap 1024 including special tokens; reject larger inputs.\n\nUse the official BERT tokenizer. Query prefix: `Represent this query for searching relevant code: `; documents are raw source. Right padding, zero token-type IDs. Do not silently truncate or apply mean pooling/L2 normalization.\n\nSee artifact-manifest.json, SHA256SUMS, parity-summary.json, MODEL_CARD.md and NOTICE.md. Reproduction uses tools/embeddings/reference_export.py and the pinned reference-requirements.lock in Anatomy. No native library or Python runtime is embedded in this package.\n");
await copyFile(new URL("../tools/embeddings/reference-requirements.lock",import.meta.url),path.join(output,"reference-requirements.lock"),constants.COPYFILE_EXCL);
console.log(JSON.stringify({prepared:true,published:false,files:codeRankFp32.files.length,bundleBytes:codeRankFp32.files.reduce((n,f)=>n+f.bytes,0)}));
