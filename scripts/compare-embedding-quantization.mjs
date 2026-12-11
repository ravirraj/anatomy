import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {createLocalBackend} from '../lib/embeddings/local.ts';
import {createEmbeddingProvider,vectorSpaceId} from '../lib/embeddings/provider.ts';
import {codeRankFp32} from '../lib/embeddings/model-manifest.ts';
import {cosine} from './embedding-evaluation.mjs';
if(process.env.EMBEDDING_LOCAL_ACCEPTANCE!=='true')throw Error('Explicit local acceptance required');
const directory=process.argv[2],reference=JSON.parse(readFileSync(path.join(process.env.EMBEDDING_EXPORT_DIR,'reference-parity.json'))),manifest=JSON.parse(readFileSync(path.join(directory,'experimental-manifest.json')));
assert.notEqual(vectorSpaceId(manifest.identity),vectorSpaceId(codeRankFp32.identity));
const backend=createLocalBackend({modelDirectory:directory,runtimeDirectory:path.resolve('tools/embeddings/runtime'),threads:2,batchSize:4,manifest}),provider=createEmbeddingProvider(backend,{timeoutMs:120000});let maximum=0,sum=0,values=0,minCosine=1,cases=0,paddingMax=0;
try{for(const r of reference.records){if(r.inputs.some(t=>!t.trim()))continue;const result=await provider.embed({kind:r.kind,inputs:r.inputs});assert.equal(result.ok,true,JSON.stringify(result));for(let i=0;i<r.inputs.length;i++){const v=result.vectors[i],expected=r.reference[i];minCosine=Math.min(minCosine,cosine(v,expected));v.forEach((x,j)=>{const error=Math.abs(x-expected[j]);maximum=Math.max(maximum,error);sum+=error;values++;});const single=await provider.embed({kind:r.kind,inputs:[r.inputs[i]]});assert.equal(single.ok,true);v.forEach((x,j)=>{paddingMax=Math.max(paddingMax,Math.abs(x-single.vectors[0][j]));});}cases++;}
console.log(JSON.stringify({experimental:true,accepted:false,cases,maxAbsoluteError:maximum,meanAbsoluteError:sum/values,minimumCosine:minCosine,paddingMax,spaceId:vectorSpaceId(manifest.identity),fp32SpaceId:vectorSpaceId(codeRankFp32.identity),metrics:backend.diagnostics()}));}finally{await provider.close();}
