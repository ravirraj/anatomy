import pg from "pg";
import { publicationAttestor, type ValidatorRpc } from "../semantic/publication-attestation.ts";
import { scopedPublicationReader } from "../semantic/publication-reader.ts";
import { ReadbackBudgetError, type FrozenScope } from "../semantic/publication-validation.ts";

const login = "anatomy_publication_validator_login";

async function main(scope: FrozenScope) {
  const url = new URL(process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_URL ?? "");
  const local = ["127.0.0.1", "[::1]"].includes(url.hostname);
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const database = decodeURIComponent(url.pathname.slice(1));
  const ca = process.env.ANATOMY_PUBLICATION_VALIDATOR_DATABASE_CA?.trim();
  if (!["postgres:", "postgresql:"].includes(url.protocol) || user !== login
    || !password || !database || /[/\0]/.test(database) || !url.hostname || url.search || url.hash) {
    throw Error("Invalid validator configuration");
  }
  const client = new pg.Client({
    host: url.hostname.replace(/^\[|\]$/g, ""), port: url.port ? Number(url.port) : 5432,
    user, password, database, ssl: !local || ca ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : false,
    connectionTimeoutMillis: 3_000, statement_timeout: 8_000, query_timeout: 10_000,
    application_name: "anatomy-publication-validator",
  });
  client.on("error", () => {});
  try {
    await client.connect();
    const { rows } = await client.query(`
      select r.rolname as identity from pg_catalog.pg_roles r
      where r.rolname=session_user and current_user=session_user and r.rolcanlogin
        and not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication)
        and pg_catalog.pg_has_role(r.oid,'anatomy_publication_validator','USAGE')
        and not exists (
          select 1 from pg_catalog.pg_roles inherited where inherited.rolname not in
            (session_user,'anatomy_publication_validator')
            and pg_catalog.pg_has_role(r.oid,inherited.oid,'MEMBER')
        )`);
    if (rows.length !== 1 || rows[0].identity !== login) throw Error("Unexpected validator role");

    const reader = scopedPublicationReader(async (sql, args, maxBytes) => {
      // Size the exact JSON on the database side before pg receives or decodes it.
      const { rows: bounded } = await client.query(`
        with payload as (select coalesce(json_agg(result),'[]'::json)::text as body from (${sql}) result)
        select case when octet_length(body) <= $${args.length + 1}::integer
          then body end as body from payload`, [...args, maxBytes]);
      if (bounded[0]?.body == null) throw new ReadbackBudgetError();
      return JSON.parse(bounded[0].body);
    });
    const validatorRpc: ValidatorRpc = async (name, args) => {
      const scopeArgs = [args.p_org, args.p_analysis, args.p_publication, args.p_attempt];
      const result = name === "attest_frozen_publication"
        ? await client.query("select public.attest_frozen_publication($1,$2,$3,$4,$5) as value", [...scopeArgs, args.p_proof])
        : await client.query("select public.seal_publication($1,$2,$3,$4,$5,$6) as value", [...scopeArgs, args.p_attestation, args.p_prior]);
      return result.rows[0]?.value;
    };
    const attestor = publicationAttestor(reader, validatorRpc);
    const outcome = await attestor.validateAndAttest(scope, {
      isolatedProcess: true,
      onBudgetExceeded: (limit, usage) => {
        console.error("publication-validation:validation-budget:" + limit);
        console.error("publication-resources:" + JSON.stringify(usage));
      },
    });
    if (outcome.status !== "attested") {
      console.error("publication-validation:" + outcome.code);
      throw Error("Frozen publication failed physical validation");
    }
    await attestor.seal(scope, outcome.receipt);
  } finally {
    await client.end();
  }
}

try {
  await main(JSON.parse(process.argv[2]));
} catch {
  // Never put driver errors, DSNs or source content in the writer process logs.
  process.exitCode = 1;
}
