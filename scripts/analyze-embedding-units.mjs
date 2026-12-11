import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {prepareEmbeddingUnits} from '../lib/embeddings/units.ts';
import {documentBatches} from '../lib/embeddings/batches.ts';
const require=createRequire(path.resolve('tools/embeddings/runtime/package.json'));
const {Tokenizer}=require('@huggingface/tokenizers');
const model=process.env.EMBEDDING_EXPORT_DIR;
const tokenizer=new Tokenizer(JSON.parse(readFileSync(path.join(model,'tokenizer.json'))),JSON.parse(readFileSync(path.join(model,'tokenizer_config.json'))));
const chunks=JSON.parse(readFileSync(process.argv[2]));
const count=text=>tokenizer.encode(text).ids.length;
const tiny=chunks.filter(c=>Buffer.byteLength(c.text)<32),categories={};
for(const c of tiny){const t=c.text.trim();const category=!t?'whitespace':/^(\/\/|\/\*|\*|\*\/)/u.test(t)?'comment':/^[\p{P}\p{S}\s]+$/u.test(t)?'delimiter':/^(import |export .* from |.*require\()/u.test(t)?'import':c.declaration?(c.type==='declaration'?'complete-declaration':'parent-or-declaration-fragment'):'implementation-window';categories[category]=(categories[category]??0)+1;}
const policies=[];
for(const group of [false,true])for(const maxTokens of group?[384,512,768]:[512]){
 const start=performance.now(),units=prepareEmbeddingUnits(chunks,{tokenCount:count,group,maxTokens});
 for(const lengthAware of [false,true]){let padded=0,calls=0;for(const b of documentBatches(units,u=>u.tokens,{batchSize:2,lengthAware})){padded+=Math.max(...b.map(x=>x.tokens))*b.length;calls++;}policies.push({group,maxTokens,lengthAware,units:units.length,tokens:units.reduce((n,u)=>n+u.tokens,0),paddedTokens:padded,calls,preparationMs:performance.now()-start,maxTokensActual:Math.max(...units.map(u=>u.tokens))});}
}
const result={chunks:chunks.length,bytes:chunks.reduce((n,c)=>n+Buffer.byteLength(c.text),0),tiny:tiny.length,categories,policies};if(process.argv[3])writeFileSync(process.argv[3],JSON.stringify(result,null,2));console.log(JSON.stringify(result));
