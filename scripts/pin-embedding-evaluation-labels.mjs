import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {digest} from '../lib/embeddings/chunks.ts';
import {validateQuestions,selectCorpus} from './embedding-evaluation.mjs';
// Explicit dataset-authoring command. Never imported by corpus preparation,
// inference, retrieval or ranking. Run once before freezing evaluation policy.
const config=JSON.parse(readFileSync(process.argv[2])),seeds=JSON.parse(readFileSync(new URL('./fixtures/embedding-generalization-seeds.json',import.meta.url))),result={version:1,note:seeds.note,corpora:[]};
for(const p of config.corpora){
 const chunks=selectCorpus(JSON.parse(readFileSync(path.join(p.directory,'chunks.json'))),p),files=new Map();
 for(const c of chunks)files.set(c.path,(files.get(c.path)??'')+c.text);
 const questions=seeds.corpora[p.id].map(([split,file,marker,q],i)=>{
  const evidence=[];
  if(file){const text=files.get(file);assert.equal(typeof text,'string',file);const at=text.indexOf(marker);assert.ok(at>=0,`${p.id}/${file}: missing ${marker}`);
   const begin=text.lastIndexOf('\n',at-1)+1;let end=begin;for(let line=0;line<12&&end<text.length;line++){const newline=text.indexOf('\n',end);end=newline<0?text.length:newline+1;}
   const startByte=Buffer.byteLength(text.slice(0,begin)),endByte=Buffer.byteLength(text.slice(0,end)),source=chunks.find(c=>c.path===file&&c.extent.startByte<=startByte&&c.extent.endByte>startByte);
   evidence.push({path:file,sourceHash:source.contentHash,startByte,endByte,spanHash:digest([...Buffer.from(text).subarray(startByte,endByte)]),declarationId:source.declaration?.id??null});
  }
  return {id:`${p.id}-${String(i+1).padStart(2,'0')}`,split,q,evidence};
 });
 validateQuestions(questions,chunks);writeFileSync(p.labels,JSON.stringify({version:1,repository:p.repository,revision:p.revision,questions},null,2)+'\n');result.corpora.push({id:p.id,repository:p.repository,revision:p.revision,questions});
}
writeFileSync(process.argv[3],JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result.corpora.map(c=>({id:c.id,questions:c.questions.length}))));
