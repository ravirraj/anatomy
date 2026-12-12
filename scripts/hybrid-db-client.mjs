import assert from 'node:assert/strict';
import {databaseRpc} from './semantic-index-db-fixture.mjs';
import {matchesEdgeFocus} from './qa-performance-harness.mjs';

// Test transport only: production uses the caller's Supabase client. Every read
// below executes as authenticated with real RLS. No private-vector reads, answer
// labels, candidate implementation, or alternate vector storage lives here.
export function hybridDbClient(client,counts={}) {
  let tail=Promise.resolve();
  const execute=(sql,values)=>{const work=tail.then(()=>client.query(sql,values));tail=work.catch(()=>{});return work;};
  const identifier=v=>{assert(/^[a-z_]+$/.test(v));return v;};
  return {
    rpc(name,args){const run=async()=>{counts.rpc=(counts.rpc??0)+1;return {data:await databaseRpc(client,name,args),error:null};};
      return {abortSignal:async signal=>{signal.throwIfAborted();return run();},then(resolve,reject){return run().then(resolve,reject);}};},
    from(table){identifier(table);return {select(columns){
      const filters=[];let ordered,range;
      const top=columns.split(/,(?![^()]*\))/).map(s=>s.trim());
      const scalar=top.filter(s=>!s.includes('(')).map(identifier);
      const extras=[];
      if(columns.includes('file_roles('))extras.push("coalesce((select jsonb_agg(jsonb_build_object('role',r.role,'source',r.source)) from public.file_roles r where r.file_id=t.id),'[]'::jsonb) file_roles");
      if(columns.includes('projects(')||columns.includes('project:projects(')) {
        const project="(select jsonb_build_object('repo_owner',p.repo_owner,'repo_name',p.repo_name) from public.projects p where p.id=a.project_id)";
        if(table==='analyses')extras.push(project.replaceAll('a.project_id','t.project_id')+' projects');
        else extras.push("(select jsonb_build_object('commit_sha',a.commit_sha,'project',"+project+") from public.analyses a where a.id=t.analysis_id) analysis");
      }
      const read=async single=>{
        counts[table]=(counts[table]??0)+1;
        const values=[],conditions=[];
        for(const f of filters){
          if(f.kind==='or'){conditions.push('('+f.parts.map(p=>{values.push(p.values);return 't.'+p.key+'=any($'+values.length+'::uuid[])';}).join(' or ')+')');continue;}
          identifier(f.key);
          if(f.value===null){conditions.push('t.'+f.key+' is null');continue;}
          values.push(f.value);
          conditions.push('t.'+f.key+(f.kind==='in'?'=any($'+values.length+')':'=$'+values.length));
        }
        const sql='select '+[...scalar.map(c=>'t.'+c),...extras].join(',')+' from public.'+table+' t'+(conditions.length?' where '+conditions.join(' and '):'')+
          (ordered?' order by t.'+identifier(ordered):'')+' limit 20000';
        let rows=(await execute(sql,values)).rows;
        for(const row of rows)for(const key of Object.keys(row))if(row[key] instanceof Date)row[key]=row[key].toISOString();
        for(const row of rows)for(const key of ['lines','line','end_line','size','bytes'])if(typeof row[key]==='string'&&/^\d+$/.test(row[key]))row[key]=Number(row[key]);
        const count=rows.length;if(range)rows=rows.slice(range[0],range[1]+1);
        return {data:single?rows[0]??null:rows,count,error:null};
      };
      const query={eq(key,value){filters.push({key,value});return query;},is(key,value){return query.eq(key,value);},
        in(key,value){filters.push({key,value,kind:'in'});return query;},
        or(expression){matchesEdgeFocus(expression,{});const parts=[...expression.matchAll(/(source_file_id|target_file_id)\.in\.\(([-a-zA-Z0-9_,]+)\)/g)].map(m=>({key:m[1],values:m[2].split(',')}));filters.push({kind:'or',parts});return query;},
        order(key){ordered=key;return query;},range(a,b){range=[a,b];return query;},
        maybeSingle:()=>read(true),single:()=>read(true),then(resolve,reject){return read(false).then(resolve,reject);}};
      return query;
    }};},
  };
}
