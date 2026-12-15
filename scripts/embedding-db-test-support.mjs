// Explicit task-owned Docker database only; never reads .env or a remote URL.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync} from 'node:fs';
import pg from 'pg';
async function connectExplicitLocalDisposableDb(name) {
  assert.equal(name, 'anatomy-stage3b-db', 'Explicit local test DB only supports primary database target');
  assert.notEqual(process.env.NODE_ENV, 'production', 'Refusing to run DB tests in production');
  assert.equal(process.env.ANATOMY_TEST_DATABASE_DISPOSABLE, 'true', 'ANATOMY_TEST_DATABASE_DISPOSABLE=true is required for explicit local test DB');
  const raw = process.env.ANATOMY_TEST_DATABASE_URL?.trim();
  assert(raw, 'ANATOMY_TEST_DATABASE_URL is required when ANATOMY_USE_LOCAL_TEST_DB=1 or --local is set');
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('ANATOMY_TEST_DATABASE_URL must be a valid URL');
  }
  assert(url.protocol === 'postgres:' || url.protocol === 'postgresql:', 'ANATOMY_TEST_DATABASE_URL must use postgres://');
  assert(['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname), `Refusing non-loopback test DB host: ${url.hostname}`);
  const dbName = (url.pathname || '/postgres').replace(/^\//, '') || 'postgres';
  assert(dbName === 'postgres' || /^anatomy_(?:test|ci)_[a-z0-9_]+$/.test(dbName), `Unsafe test database name: ${dbName}`);
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const { rows } = await client.query("select to_regclass('semantic_indexing.indexes') as idx");
  if (!rows[0]?.idx) {
    await client.end().catch(() => {});
    throw new Error('Explicit local test DB does not have semantic_indexing migrations applied');
  }
  return client;
}

export async function isolatedDatabase(name='anatomy-stage3b-db') {
  if (process.env.ANATOMY_USE_LOCAL_TEST_DB === '1' || process.argv.includes('--local')) {
    return connectExplicitLocalDisposableDb(name);
  }
  assert(['anatomy-stage3b-db','anatomy-stage3b-no-vector'].includes(name));
  const info=JSON.parse(execFileSync('docker',['inspect',name],{encoding:'utf8'}))[0];
  assert.equal(info.Config.Labels['anatomy.stage'],'3b');assert.equal(info.Config.Labels['anatomy.owner'],'codex');
  assert(info.State.Running);assert.equal(info.Mounts.length,1); // Docker-owned anonymous PGDATA only.
  const port=info.NetworkSettings.Ports['5432/tcp']?.[0];
  assert.equal(port?.HostIp,'127.0.0.1');
  const database=process.env.ANATOMY_STAGE3B_TEST_DATABASE??'postgres';
  assert(database==='postgres'||/^anatomy_stage3b_[a-z0-9_]+$/.test(database));
  const client=new pg.Client({host:'127.0.0.1',port:Number(port.HostPort),user:'postgres',password:'anatomy-stage3b-isolated-test',database});
  await client.connect();return client;
}
export async function replay(client,{baseline=false}={}) {
  const {rows}=await client.query("select to_regclass('public.analyses') t");
  assert.equal(rows[0].t,null,'replay requires an empty isolated database');
  await client.query(`do $$ begin
    if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
    if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
    end $$;
    create schema auth; create schema extensions; create extension pgcrypto with schema extensions;
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    grant usage on schema public,auth,extensions to anon,authenticated,service_role;
    grant execute on function auth.jwt() to anon,authenticated,service_role;
    alter default privileges in schema public grant select,insert,update,delete on tables to service_role;
    alter default privileges in schema public grant select on tables to authenticated;
    create schema realtime; create table realtime.messages(extension text); alter table realtime.messages enable row level security;
    create function realtime.topic() returns text language sql stable as $$ select ''::text $$;
    create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$ select $$;`);
  const files=readdirSync('supabase/migrations').filter(x=>x.endsWith('.sql')&&(!baseline||x!=='20261211092055_semantic_embedding_index.sql')).sort();
  for(const file of files) {
    await client.query('begin');
    try {await client.query(readFileSync('supabase/migrations/'+file,'utf8'));await client.query('commit');}
    catch(error){await client.query('rollback');throw Error('Migration '+file+' failed',{cause:error});}
  }
  console.log('Clean migration replay:',files.length,'migrations');
}
if(process.argv.includes('--replay')) {const c=await isolatedDatabase();try{await replay(c,{baseline:process.argv.includes('--baseline')});}finally{await c.end();}}
