import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {readJson,selectCorpus,verifyEvaluationCorpus,validateQuestions,scoreCandidates,summarizeScores} from './embedding-evaluation.mjs';
import {lexicalEvaluator} from './embedding-lexical-evaluation.mjs';
const [configFile,resultFile]=process.argv.slice(2),config=readJson(configFile),result=readJson(resultFile);
for(const profile of config.corpora){
 const corpus=selectCorpus(readJson(path.join(profile.directory,'chunks.json')),profile),analysis=readJson(path.join(profile.directory,'analysis.json')),questions=readJson(profile.labels).questions;
 verifyEvaluationCorpus(corpus,analysis);validateQuestions(questions,corpus);const evaluator=await lexicalEvaluator(analysis,corpus),rows=[];
 try{for(const q of questions){const at=performance.now(),candidates=await evaluator.retrieve(q.q);rows.push({id:q.id,split:q.split,...scoreCandidates(q,candidates,config.budgets),retrievalMs:performance.now()-at});}}finally{evaluator.close();}
 const entry=result.corpora.find(c=>c.id===profile.id);entry.invalidatedLexical=entry.lexical;entry.lexical={strictEdgeFocus:true,summary:Object.fromEntries(['development','heldout'].map(split=>[split,summarizeScores(rows.filter(r=>r.split===split))])),rows};console.log(JSON.stringify({corpus:profile.id,...entry.lexical.summary}));
}
writeFileSync(resultFile,JSON.stringify(result,null,2));
