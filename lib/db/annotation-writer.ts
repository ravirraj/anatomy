import "server-only";
import pg from "pg";
import type { PoolConfig } from "pg";
import { isModelRole, type ModelRole } from "../roles.ts";

const login = "anatomy_annotation_writer_login";
const authority = "anatomy_annotation_writer";
const urlKey = "ANATOMY_ANNOTATION_DATABASE_URL";
const caKey = "ANATOMY_ANNOTATION_DATABASE_CA";
const maxConnections = 2;

let pool: pg.Pool | undefined;
let closing: Promise<void> | undefined;
let inFlight = 0;

function configuration(): PoolConfig {
  const value = process.env[urlKey]?.trim();
  if (!value) throw new Error("Annotation database connection is not configured.");
  try {
    const url = new URL(value);
    const user = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    const database = decodeURIComponent(url.pathname.slice(1));
    if (!["postgres:", "postgresql:"].includes(url.protocol)
      || !new RegExp(`^${login}(\\.[a-z0-9]+)?$`).test(user)
      || !password || !database || /[/\u0000]/.test(database)
      || !url.hostname || url.search || url.hash) throw new Error();
    const local = ["127.0.0.1", "[::1]"].includes(url.hostname);
    const ca = process.env[caKey]?.trim();
    // Pass explicit fields so pg cannot reinterpret URL parameters as SSL overrides.
    return {
      host: url.hostname.replace(/^\[|\]$/g, ""), port: url.port ? Number(url.port) : 5432,
      user, password, database,
      ssl: !local || ca ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : false,
      max: maxConnections, connectionTimeoutMillis: 3_000, idleTimeoutMillis: 10_000,
      statement_timeout: 3_000, query_timeout: 4_000, allowExitOnIdle: true,
      application_name: "anatomy-annotation-writer", options: "-c search_path=pg_catalog",
    };
  } catch {
    throw new Error("Annotation database configuration is invalid.");
  }
}

function connectionPool(): pg.Pool {
  if (closing) throw new Error("Annotation database connection is closing.");
  if (!pool) {
    pool = new pg.Pool(configuration());
    // pg discards the failed idle connection. Driver errors can contain secrets.
    pool.on("error", () => {});
  }
  return pool;
}

async function withConnection<T>(run: (connection: pg.Pool) => Promise<T>, message: string): Promise<T> {
  if (inFlight >= maxConnections) throw new Error("Annotation database connection is busy.");
  const connection = connectionPool();
  inFlight++;
  try {
    return await run(connection);
  } catch {
    throw new Error(message);
  } finally {
    inFlight--;
  }
}

/** Verifies the dedicated session without returning its connection configuration. */
export async function probeAnnotationWriter(): Promise<{ identity: string; tls: boolean }> {
  return withConnection(async connection => {
    const { rows } = await connection.query<{ identity: string; isolated: boolean; tls: boolean }>(
      `select session_user::text as identity,
        current_user = session_user and r.rolcanlogin and not
          (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication)
        and not exists (
          select 1 from pg_catalog.pg_roles inherited
          where inherited.rolname not in (session_user, $2)
            and pg_catalog.pg_has_role(r.oid, inherited.oid, 'MEMBER')
        )
        and not exists (
          select 1 from pg_catalog.pg_class t
          join pg_catalog.pg_namespace n on n.oid=t.relnamespace
          where n.nspname='public' and t.relkind in ('r','p','v','m','f')
            and (pg_catalog.has_table_privilege(t.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              or pg_catalog.has_any_column_privilege(t.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
        ) as isolated,
        coalesce((select ssl from pg_catalog.pg_stat_ssl where pid=pg_catalog.pg_backend_pid()), false) as tls
      from pg_catalog.pg_roles r where r.rolname=session_user and r.rolname=$1`,
      [login, authority],
    );
    const row = rows[0];
    if (rows.length !== 1 || row.identity !== login || !row.isolated) throw new Error();
    return { identity: row.identity, tls: row.tls };
  }, "Annotation database connection or identity verification failed.");
}

/** The caller must supply the exact identity from its caller-authorized lookup. */
export async function persistAnnotationRole(
  target: { organizationId: string; analysisId: string; publicationId: string; fileId: string },
  role: ModelRole,
): Promise<ModelRole> {
  if (!isModelRole(role)) throw new Error("Invalid annotation model role.");
  return withConnection(async connection => {
    const { rows } = await connection.query<{ role: unknown }>(
      "select public.persist_analysis_file_model_role($1::text, $2::uuid, $3::uuid, $4::uuid, $5::text) as role",
      [target.organizationId, target.analysisId, target.publicationId, target.fileId, role],
    );
    const winner = rows[0]?.role;
    if (rows.length !== 1 || typeof winner !== "string" || !isModelRole(winner)) throw new Error();
    return winner;
  }, "Annotation role could not be persisted.");
}

/** Call from the owning process's shutdown path and from integration tests. */
export function closeAnnotationWriter(): Promise<void> {
  if (!pool) return closing ?? Promise.resolve();
  if (!closing) {
    closing = pool.end().finally(() => { pool = undefined; closing = undefined; });
  }
  return closing;
}
