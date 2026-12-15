import { cursorFor, ReadbackBudgetError, READBACK_LIMITS, pk, type Cursor, type FrozenScope, type FrozenSnapshot, type PublicationReader } from "./publication-validation.ts";
import { WRITER_TABLES } from "./writer-tables.ts";
import type { SqlRow } from "./writer-rows.ts";

/** The backend executor must bind parameters and enforce its response-byte cap
 * before decoding. This reader deliberately has no dependency on a DB driver. */
export type PublicationQuery = (sql: string, parameters: readonly (number | string)[], maxResponseBytes: number) => Promise<SqlRow[]>;
const eligible = `
  p.organization_id = $1::text and p.analysis_id = $2::uuid
  and p.publication_id = $3::uuid and p.attempt = $4::bigint and p.state = 'frozen'
  and exists (select 1 from public.analyses a where a.organization_id=p.organization_id
    and a.id=p.analysis_id and a.candidate_publication_id=p.publication_id)`;
const values = (scope: FrozenScope) => [scope.organizationId, scope.analysisId, scope.publicationId, scope.attempt] as const;
const numeric = new Set(["ordinal", "input_ordinal", "fragment_no", "span_no", "resolution_no", "evidence_no", "type_use_no"]);
const uuidKeyTables = new Set([
  "file_roles", "edges", "routes", "manifests", "dependencies", "symbols", "config_references", "entry_points", "files",
]);
const identifier = (column: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(column)) throw Error("invalid publication reader identifier");
  return column;
};

export function scopedPublicationReader(query: PublicationQuery, mode: "frozen-candidate" | "current-sealed" = "frozen-candidate"): PublicationReader {
  // The optional trusted indexing reader shares the same reconstruction and
  // commitment validation. Default validator/candidate behavior is unchanged.
  const eligibility = mode === "current-sealed" ? eligible.replace("p.state = 'frozen'", "p.state = 'sealed'")
    .replace("a.candidate_publication_id=p.publication_id", "a.active_publication_id=p.publication_id and a.status='complete'") : eligible;
  let buffered: { table: string; afterKey: string; rows: SqlRow[]; exhausted: boolean } | null = null;
  return {
    async frozen(scope) {
      const rows = await query(`select p.organization_id, p.analysis_id, p.publication_id, p.attempt,
        p.frozen_at, p.manifest_digest, p.expected_manifest_digest, p.envelope_digest, p.revision_j,
        p.semantics_status, p.absent_reason,
        case when octet_length(p.expected_manifest::text) <= 4194304 then
          jsonb_build_array('anatomy.publication.plan.v1',p.organization_id,p.analysis_id,p.publication_id,
            p.attempt,p.envelope_digest,p.expected_manifest)::text
        end as plan_preimage
        from public.analysis_publications p where ${eligibility}`, values(scope), 9 * 1024 * 1024);
      if (rows.length === 0) return null;
      if (rows.length !== 1) throw Error("ambiguous frozen publication");
      const r = rows[0];
      if (r.plan_preimage === null) throw new ReadbackBudgetError();
      if (r.semantics_status !== "present" && r.semantics_status !== "absent") throw Error("invalid publication status");
      const string = (value: unknown) => {
        if (typeof value !== "string") throw Error("invalid frozen publication metadata");
        return value;
      };
      if (!Number.isSafeInteger(r.attempt)) throw Error("invalid frozen attempt");
      return {
        scope: { organizationId: string(r.organization_id), analysisId: string(r.analysis_id),
          publicationId: string(r.publication_id), attempt: Number(r.attempt) },
        frozenAt: string(r.frozen_at), freezeToken: string(r.manifest_digest),
        planDigest: string(r.expected_manifest_digest), envelopeDigest: string(r.envelope_digest), revisionJ: string(r.revision_j),
        presence: r.semantics_status === "present" ? { status: "present" } : { status: "absent", reason: string(r.absent_reason) },
        planPreimage: string(r.plan_preimage),
      } satisfies FrozenSnapshot;
    },
    async page(scope, table, after: Cursor | null, limit) {
      if (!Object.hasOwn(WRITER_TABLES, table) || !Number.isSafeInteger(limit) || limit < 1 || limit > READBACK_LIMITS.pageRows) throw Error("invalid publication page");
      const definition = WRITER_TABLES[table], keys = pk(table);
      if (after && keys.length !== after.length) throw Error("invalid publication cursor");
      const afterKey = JSON.stringify(after);
      if (buffered && buffered.table === table && buffered.afterKey === afterKey) {
        if (buffered.rows.length > 0) {
          const slice = buffered.rows.splice(0, limit);
          buffered.afterKey = JSON.stringify(cursorFor(table, slice[slice.length - 1]));
          return { scope, rows: slice };
        }
        if (buffered.exhausted) return { scope, rows: [] };
      }
      buffered = null;
      const uuidPk = uuidKeyTables.has(table);
      const ordered = (alias: string) => uuidPk ? [`${alias}.id`]
        : keys.map(key => numeric.has(key) ? `${alias}.${identifier(key)}` : `${alias}.${identifier(key)}::text collate "C"`);
      const order = ordered("t");
      const cursor = after ? (uuidPk ? `and t.id > $6::uuid`
        : keys.length ? `and row(${order.join(",")}) > row(${keys.map((key, i) =>
          numeric.has(key) ? `$${i + 6}::bigint` : `$${i + 6}::text collate "C"`).join(",")})` : "and false") : "";
      const ownership = table === "file_roles"
        ? "f.organization_id=$1::text and f.analysis_id=$2::uuid and f.publication_id=$3::uuid"
        : "t.analysis_id=$2::uuid and t.publication_id=$3::uuid";
      // A new tenant can have one estimated row but hundreds of actual roles.
      // A correlated EXISTS may then rescan every scoped file for every role
      // on each cursor page. Keep the file-id lookup parameterized. OFFSET 0
      // is an optimizer fence; both tables still enforce their original RLS.
      const relation = table === "file_roles"
        ? `public.files f cross join lateral (select ${definition.columns.map(k => `r.${identifier(k)}`).join(",")}
            from public.file_roles r where r.file_id=f.id and r.organization_id=$1::text offset 0) t`
        : `public.${identifier(table)} t`;
      const batchLimit = Math.min(limit * 16, 256);
      const recordOrder = order.length ? "order by " + ordered("record").join(",") : "";
      const response = await query(`select payload from (
          select case when octet_length(row_to_json(record)::text) <= 1048576 then row_to_json(record) end as payload,
            sum(octet_length(row_to_json(record)::text)) over (${recordOrder}) as running_bytes,
            row_number() over (${recordOrder}) as rn
          from lateral (select ${definition.columns.map(k => `t.${identifier(k)}`).join(",")}
            from ${relation} where t.organization_id=$1::text and ${ownership}
            and exists (select 1 from public.analysis_publications p where ${eligibility}) ${cursor}
            ${order.length ? "order by " + order.join(",") : ""} limit $5::integer) record
        ) batched where rn = 1 or running_bytes <= 2097152 order by rn`,
        [...values(scope), batchLimit, ...(after ?? [])], 3 * 1024 * 1024 + 1024);
      if (response.length > batchLimit) throw Error("invalid physical page size");
      const rows = response.map(row => {
        if (row.payload === null) throw new ReadbackBudgetError();
        if (!row.payload || typeof row.payload !== "object" || Array.isArray(row.payload)) throw Error("invalid physical page payload");
        return row.payload as SqlRow;
      });
      const slice = rows.splice(0, limit);
      const nextAfterKey = slice.length > 0 ? JSON.stringify(cursorFor(table, slice[slice.length - 1])) : afterKey;
      buffered = { table, afterKey: nextAfterKey, rows, exhausted: response.length === 0 };
      return { scope, rows: slice };
    },
  };
}
