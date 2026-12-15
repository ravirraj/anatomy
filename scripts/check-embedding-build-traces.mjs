import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import path from 'node:path';
const root=process.argv[2]??'.next',traces=[];
function walk(directory) {
  for(const entry of readdirSync(directory,{withFileTypes:true})) {
    const file=path.join(directory,entry.name);
    if(entry.isDirectory())walk(file);else if(entry.name.endsWith('.nft.json'))traces.push(file);
  }
}
walk(root);assert(traces.length>0,'Build before checking embedding traces');
const matches=[];
const benchmarkFiles=[];
const sharedEvaluationHelpers=[];
for(const trace of traces)for(const file of JSON.parse(readFileSync(trace)).files??[])
  {if(/(?:\.cache[\\/]anatomy-embeddings|onnxruntime|huggingface[\\/]tokenizers|tools[\\/]embeddings[\\/]runtime[\\/]node_modules|model\.onnx)/i.test(file))matches.push({trace,file});
  if(/scripts[\\/](?:[^\\/]*hybrid-quality[^\\/]*\.(?:mjs|ts)|fixtures[\\/]hybrid-quality-[^\\/]*\.json)/i.test(file))benchmarkFiles.push({trace,file});
  if(/scripts[\\/](?:qa-performance-harness|embedding-lexical-evaluation)\.mjs$/i.test(file))sharedEvaluationHelpers.push({trace,file});}
console.log(JSON.stringify({traces:traces.length,optionalRuntimeOrWeights:matches.length,qualityBenchmarkFiles:benchmarkFiles.length,sharedEvaluationHelpers:sharedEvaluationHelpers.length}));
assert.equal(matches.length,0,'Ordinary app traces must not include optional embedding artifacts/runtime');
assert.equal(benchmarkFiles.length,0,'Ordinary app traces must not include quality labels/evaluation helpers');
assert.equal(sharedEvaluationHelpers.length,0,'Ordinary app traces must not include shared offline harnesses');
