import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { loadStoredAnalysis } from "../lib/analysis/load.ts";
import { loadFileInput } from "../lib/analysis/context.ts";
import { checkExplanationPublication, pinExplanationPublication } from "../lib/analysis/explanation-publication.ts";
import type { Database } from "../lib/supabase/database.types.ts";
import { WRITER_TABLES } from "../lib/semantic/writer-tables.ts";
import { pk, cursorFor, compareCursor, validateFrozenPublication, type Cursor, type FrozenSnapshot } from "../lib/semantic/publication-validation.ts";
import type { SqlRow } from "../lib/semantic/writer-rows.ts";
import type { disposableWriterDb } from "./semantic-writer-db-support.ts";

type Snapshot = Omit<FrozenSnapshot, "scope" | "presence"> & FrozenSnapshot["scope"] & {
  semanticsStatus: "present" | "absent"; absentReason: string; rowCount: number; physicalBytes: number;
  plannerVersion: number; mappingVersion: number;
};
type Page = { rows: SqlRow[]; nextCursor: Cursor | null; rowCount: number; physicalBytes: number; publicationId: string };

export async function checkServingPublicationDb(
  db: ReturnType<typeof disposableWriterDb>,
  owner: { organizationId: string; analysisId: string },
) {
  const admin = new pg.Client({ connectionString: db.status.DB_URL });
  const caller = new pg.Client({ connectionString: db.status.DB_URL });
  await admin.connect();
  await caller.connect();
  let passed = 0;
  function pass(name: string) { passed++; console.log("PASS serving DB " + name); }
  const setClaims = (organizationId: string) => caller.query(
    "select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ role: "authenticated", o: { id: organizationId } })]);
  const snapshot = async (client = caller, id = owner.analysisId): Promise<Snapshot> =>
    (await client.query("select public.read_serving_publication($1,$2) as data", [owner.organizationId,id])).rows[0].data;
  try {
    await caller.query("set role authenticated");
    await setClaims(owner.organizationId);
    const pinned = await snapshot();
    const scope = { ...owner, publicationId: pinned.publicationId, attempt: pinned.attempt };
    assert.equal(pinned.organizationId, owner.organizationId);
    assert.equal(pinned.analysisId, owner.analysisId);
    assert.equal(pinned.plannerVersion, 1);
    assert.equal(pinned.mappingVersion, 1);
    const expected = (await admin.query(`select encode(convert_to(jsonb_build_array('anatomy.publication.plan.v1',
      organization_id,analysis_id,publication_id,attempt,envelope_digest,expected_manifest)::text,'UTF8'),'hex') as encoded
      from public.analysis_publications where publication_id=$1`, [pinned.publicationId])).rows[0].encoded;
    assert.equal(Buffer.from(pinned.planPreimage, "utf8").toString("hex"), expected);
    assert(!pinned.planPreimage.endsWith("\n"));
    pass("exact PostgreSQL commitment bytes and serving identity");

    const page = async (family: string, after: unknown = null, size = 1, overrides: unknown[] = []): Promise<Page> => {
      const args: unknown[] = [owner.organizationId,owner.analysisId,pinned.publicationId,pinned.attempt,pinned.freezeToken,
        family,after === null ? null : JSON.stringify(after),size];
      overrides.forEach((value,index) => { if (value !== undefined) args[index]=value; });
      return (await caller.query("select public.read_serving_publication_page($1,$2,$3,$4,$5,$6,$7,$8) as data",args)).rows[0].data;
    };
    const catalog = (await caller.query("select family, columns, keys from anatomy_serving_read.catalog()")).rows;
    assert.equal(catalog.length, 43);
    let count = 0, bytes = Buffer.byteLength(pinned.planPreimage), multipage = 0;
    for (const { family, columns, keys } of catalog) {
      assert.deepEqual(columns, WRITER_TABLES[family].columns);
      assert.deepEqual(keys, pk(family));
      let after: Cursor | null = null;
      do {
        const data = await page(family, after);
        assert.equal(data.publicationId, pinned.publicationId);
        assert.equal(data.rowCount, data.rows.length);
        assert(data.rows.length <= 1);
        for (const row of data.rows) {
          if (after) assert(compareCursor(after, cursorFor(family, row)) < 0);
          assert.equal(row.organization_id, owner.organizationId);
          if (family !== "file_roles") assert.equal(row.publication_id, pinned.publicationId);
        }
        count += data.rowCount;
        bytes += data.physicalBytes;
        if (data.nextCursor) {
          assert.deepEqual(data.nextCursor, cursorFor(family, data.rows[0]));
          multipage++;
        }
        after = data.nextCursor;
      } while (after !== null);
    }
    assert(multipage > 0);
    assert.equal(count, pinned.rowCount);
    assert.equal(bytes, pinned.physicalBytes);
    const result = await validateFrozenPublication({
      frozen: async () => {
        const s = await snapshot();
        return { ...s, scope, presence: s.semanticsStatus === "present" ? { status: "present" } : { status: "absent", reason: s.absentReason } };
      },
      page: async (_scope, family, after, limit) => ({ scope, rows: (await page(family,after,limit)).rows }),
    }, scope, {});
    assert.equal(result.status, "validated", JSON.stringify(result.status === "rejected" ? result.code : null));
    pass("all 43 families and bounded keysets reconstruct through the existing validator");

    for (const args of [["bogus",null,1], ["files",[],1], ["files",[null],1], ["files",{},1],
      ["files",null,17], ["files",null,0], ["semantic_signature_returns",["c","s","1"],1]] as const)
      await assert.rejects(page(args[0],args[1],args[2]), {code:"SR002"});
    const first = await page("files");
    assert(first.nextCursor);
    assert.deepEqual(await page("files",first.nextCursor), await page("files",first.nextCursor));
    pass("invalid family, partial and mistyped cursors, and out-of-range page sizes reject");

    for (const supplied of [["other"], [undefined,randomUUID()], [undefined,undefined,randomUUID()],
      [undefined,undefined,undefined,pinned.attempt+1], [undefined,undefined,undefined,undefined,"wrong"]])
      await assert.rejects(page("files",null,1,supplied),{code:"SR001"});
    await assert.rejects(snapshot(caller,randomUUID()),{code:"SR001"});
    await setClaims("other");
    await assert.rejects(snapshot(),{code:"SR001"});
    await assert.rejects(page("files"),{code:"SR001"});
    await setClaims(owner.organizationId);
    assert.equal((await admin.query(`select count(*)::int as count from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in ('read_serving_publication','read_serving_publication_page')
        and not p.prosecdef and p.proconfig @> array['search_path=""']
        and not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('service_role',p.oid,'EXECUTE')
        and has_function_privilege('authenticated',p.oid,'EXECUTE')`)).rows[0].count,2);
    pass("invoker ACL, cross-organization invisibility and exact pin rejection");

    function token(organizationId: string) {
      const jwtPayload = Buffer.from(JSON.stringify({ role:"authenticated", o:{id:organizationId},
        exp: Math.floor(Date.now()/1000)+60 })).toString("base64url");
      const unsigned = "eyJhbGciOiJIUzI1NiJ9."+jwtPayload;
      return unsigned+"."+createHmac("sha256",db.status.JWT_SECRET).update(unsigned).digest("base64url");
    }
    const call = (name: string, payload: object, jwt = token(owner.organizationId)) =>
      fetch(db.status.API_URL+"/rest/v1/rpc/"+name, {
        method:"POST",headers:{apikey:db.status.ANON_KEY,Authorization:"Bearer "+jwt,"Content-Type":"application/json"},
        body:JSON.stringify(payload),
      });
    const snapshotArgs = {p_org:owner.organizationId,p_analysis:owner.analysisId};
    const http = await call("read_serving_publication",snapshotArgs);
    assert(http.ok, "authenticated Data API snapshot failed: "+http.status);
    const body = await http.text();
    assert(Buffer.byteLength(body)<=9437184);
    assert.equal(Buffer.from((JSON.parse(body) as Snapshot).planPreimage,"utf8").toString("hex"),expected);
    const httpPage = await call("read_serving_publication_page",{
      ...snapshotArgs,p_publication:pinned.publicationId,p_attempt:pinned.attempt,p_freeze_token:pinned.freezeToken,
      p_family:"files",p_after:null,p_limit:1,
    });
    assert(httpPage.ok, "authenticated Data API page failed: "+httpPage.status);
    const pageBody = await httpPage.text();
    assert(Buffer.byteLength(pageBody)<=16781312);
    assert.deepEqual(JSON.parse(pageBody),first);
    assert(!(await call("read_serving_publication",snapshotArgs,token("other"))).ok);
    assert(!(await call("read_serving_publication",snapshotArgs,db.status.ANON_KEY)).ok);
    pass("real authenticated PostgREST response preserves commitment bytes");
    if (process.argv.includes("--loader")) {
      const client = createClient<Database>(db.status.API_URL, db.status.ANON_KEY, {
        accessToken: async () => token(owner.organizationId),
      });
      const loaded = await loadStoredAnalysis(client, {
        id: owner.analysisId, expectedPublicationId: pinned.publicationId, label: "unused legacy label",
        projects: [], coverage: {},
      });
      if (result.status !== "validated") throw new Error("physical validator must succeed before the application load");
      assert.deepEqual(loaded.result, result.envelope.base);
      assert.deepEqual(loaded.modelRoles, { "b.ts": "service" });
      assert.equal(loaded.result.files.find(file => file.path === "a.ts")?.role, "controller");
      pass("canonical application loader uses signed RPC reads and exact publication annotations");
      if (process.argv.includes("--explanation")) {
        const pin = await pinExplanationPublication(client, owner.analysisId, owner.organizationId);
        assert.equal(pin.publicationId, pinned.publicationId);
        const target = await loadFileInput(client, owner.analysisId, "b.ts", pin);
        const convention = await loadFileInput(client, owner.analysisId, "a.ts", pin);
        assert.equal(target?.input.role, "service");
        assert.equal(convention?.input.role, "controller");
        assert(target);
        await checkExplanationPublication(client, pin, target.file);
        assert(target.input.importedBy.every(edge => edge.role === null || edge.role === "controller"));
        pass("signed caller verifies exact explanation target annotation and keeps convention context");
      }
    }

    async function withCorruption(change: string, parameters: unknown[], verify: () => Promise<void>) {
      await caller.query("begin");
      try {
        await caller.query("reset role");
        await caller.query(change,parameters);
        await caller.query("set local role authenticated");
        await verify();
      } finally {
        await caller.query("rollback");
      }
    }
    async function rejectsInTransaction(operation: () => Promise<unknown>, code: string) {
      await caller.query("savepoint expected_failure");
      try {
        await assert.rejects(operation,{code});
      } finally {
        await caller.query("rollback to savepoint expected_failure");
      }
    }
    for (const state of ["frozen","failed","cancelled","superseded"]) {
      await withCorruption(`update public.analysis_publications set state=$1,sealed_at=null,
          failure_code=case when $1 in ('failed','cancelled') then 'FIXTURE' else null end
          where publication_id=$2`, [state,pinned.publicationId], async () => {
        await rejectsInTransaction(snapshot,"SR001");
        await rejectsInTransaction(() => page("files"),"SR001");
      });
    }
    await withCorruption(`update public.analyses set active_publication_id=(
      select publication_id from public.analysis_publications where analysis_id=$1 and state='sealed'
      and publication_id<>$2 and expected_manifest is not null order by attempt desc limit 1)
      where id=$1`, [owner.analysisId,pinned.publicationId], async () => {
      assert.notEqual((await snapshot()).publicationId,pinned.publicationId);
      await rejectsInTransaction(() => page("files"),"SR001");
    });
    pass("unsealed, terminal and superseded publications and stale pins fail closed");

    const update = "update public.files set skip_detail=repeat('x',$1) where publication_id=$2 and skip_reason is not null";
    await withCorruption(update,[524289,pinned.publicationId], async () => {
      await rejectsInTransaction(() => page("files",null,16),"SR003");
    });
    await withCorruption(update,[67108864,pinned.publicationId], async () => {
      await rejectsInTransaction(snapshot,"SR003");
    });
    await withCorruption(`insert into public.files(organization_id,analysis_id,publication_id,publication_key,
      path,input_ordinal,skip_reason,skip_detail,content_status)
      select $1,$2,$3,$3,'budget-'||n,n+100000,'syntax-error','fixture','absent'
      from generate_series(1,100001) n`, [owner.organizationId,owner.analysisId,pinned.publicationId], async () => {
      await rejectsInTransaction(snapshot,"SR003");
    });
    pass("oversized fields, total bytes and total rows reject before response");
  } finally {
    await Promise.all([admin.end(),caller.end()]);
  }
  console.log(`Serving publication database: ${passed} passed, 0 failed`);
}
