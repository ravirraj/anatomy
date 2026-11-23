import { canonicalJson } from "./safety.ts";
import { WRITER_TABLES } from "./writer-tables.ts";
import { digest, type SqlRow, type WriteRow } from "./writer-rows.ts";
import type { PublicationScope } from "./storage-profile.ts";

export const WRITER_LIMITS = Object.freeze({ chunkRows: 500, chunkBytes: 512 * 1024, planRows: 100_000, planBytes: 64 * 1024 * 1024 });
export type Chunk = { collection: "files"; chunkNo: number; payload: string; digest: string; rows: number; bytes: number };
const tuple = (r: SqlRow, columns: readonly string[]) => columns.some(c => r[c] == null) ? null : JSON.stringify(columns.map(c => r[c]));
export function planChunks(input: Iterable<WriteRow>, owner: PublicationScope, inputDigest: string) {
  if (!/^[a-f0-9]{64}$/.test(inputDigest)) throw Error("invalid envelope digest");
  const rows: WriteRow[] = []; let bytes = 0;
  const counts: Record<string, number> = {};
  const physicalCounts: Record<string, number> = Object.fromEntries(Object.keys(WRITER_TABLES).map(table => [table, 0]));
  const indexes = new Map<string, Map<string, number>>();
  for (const item of input) {
    const table = WRITER_TABLES[item.table]; if (!table) throw Error("unknown writer table");
    const row: SqlRow = { ...table.defaults, ...item.row, organization_id: owner.organizationId };
    if (item.table !== "file_roles") Object.assign(row, { analysis_id: owner.analysisId, publication_id: owner.publicationId });
    if (table.columns.includes("publication_key")) row.publication_key = owner.publicationId;
    const size = Buffer.byteLength(JSON.stringify(row)); bytes += size;
    if (rows.length >= WRITER_LIMITS.planRows || bytes > WRITER_LIMITS.planBytes) throw Error("writer planning budget exceeded");
    if (Object.keys(row).some(k => !table.columns.includes(k))) throw Error(`unknown column in ${item.table}`);
    const index = rows.length; rows.push({ table: item.table, row });
    physicalCounts[item.table]++;
    counts[table.collection] = (counts[table.collection] ?? 0) + (table.counted ? 1 : 0);
    for (const key of table.keys.filter(k => k.type !== "f")) {
      const value = tuple(row, key.columns); if (value === null) continue;
      const name = `${item.table}/${key.columns.join(",")}`;
      let map = indexes.get(name); if (!map) indexes.set(name, map = new Map());
      if (map.has(value) && map.get(value) !== index) throw Error(`duplicate ${item.table} identity`); map.set(value, index);
    }
  }
  // Existing sealed manifests contain 43 families. Preserve their exact
  // commitment and chunk bytes when the header needs no fragmentation.
  if (physicalCounts.analysis_compatibility_metadata_fragments === 0) delete physicalCounts.analysis_compatibility_metadata_fragments;
  const deps = rows.map(({ table: name, row }) => {
    const set = new Set<number>();
    for (const key of WRITER_TABLES[name].keys.filter(k => k.type === "f" && WRITER_TABLES[k.parent!])) {
      const value = tuple(row, key.columns); if (value === null) continue;
      const target = indexes.get(`${key.parent}/${key.references!.join(",")}`)?.get(value);
      if (target === undefined) throw Error(`missing ${name} dependency on ${key.parent}`);
      set.add(target);
    }
    return [...set].sort((a, b) => a - b);
  });
  // Iterative Kosaraju: strongly connected groups commit together; their
  // existing deferrable FKs are checked before a receipt is inserted.
  const seen = new Set<number>(), order: number[] = [];
  for (let root = 0; root < rows.length; root++) {
    if (seen.has(root)) continue;
    const stack: [number, number][] = [[root, 0]]; seen.add(root);
    while (stack.length) {
      const top = stack[stack.length - 1], next = deps[top[0]][top[1]++];
      if (next === undefined) { order.push(top[0]); stack.pop(); }
      else if (!seen.has(next)) { seen.add(next); stack.push([next, 0]); }
    }
  }
  const reverse = rows.map(() => [] as number[]); deps.forEach((d, n) => d.forEach(p => reverse[p].push(n)));
  const component = new Int32Array(rows.length).fill(-1), groups: number[][] = [];
  for (const root of order.reverse()) {
    if (component[root] !== -1) continue; const id = groups.length, members: number[] = [], stack = [root]; component[root] = id;
    while (stack.length) { const n = stack.pop()!; members.push(n); for (const p of reverse[n]) if (component[p] === -1) { component[p] = id; stack.push(p); } }
    groups.push(members.sort((a, b) => a - b));
  }
  const groupDeps = groups.map(g => new Set(g.flatMap(n => deps[n].map(p => component[p])).filter(c => c !== component[g[0]])));
  const dependents = groups.map(() => [] as number[]); groupDeps.forEach((ds, n) => ds.forEach(d => dependents[d].push(n)));
  const ready = groups.map((_, i) => i).filter(i => !groupDeps[i].size), sorted: number[][] = [];
  for (let next = 0; next < ready.length; next++) {
    const id = ready[next]; sorted.push(groups[id]);
    for (const p of dependents[id]) { groupDeps[p].delete(id); if (!groupDeps[p].size) ready.push(p); }
  }
  if (sorted.length !== groups.length) throw Error("invalid dependency graph");
  const operation = (n: number) => {
    const { table, row } = rows[n]; const data = { ...row };
    for (const key of ["organization_id", "analysis_id", "publication_id", "publication_key"]) delete data[key]; return { table, row: data };
  };
  const serialize = (ids: number[]) => canonicalJson({ inputDigest, operations: ids.map(operation) });
  const envelopeBytes = Buffer.byteLength(serialize([]));
  // Each operation adds its canonical JSON bytes and one separator, except
  // the first. Count it once rather than reserializing every growing chunk.
  const groupBytes = sorted.map(group => group.reduce((sum, id) =>
    sum + Buffer.byteLength(canonicalJson(operation(id))) + 1, 0));
  for (const [index, group] of sorted.entries()) {
    if (group.length > WRITER_LIMITS.chunkRows || envelopeBytes + groupBytes[index] - 1 > WRITER_LIMITS.chunkBytes) {
      throw Error("recursive dependency group exceeds transaction budget");
    }
  }
  function* chunks(): Generator<Chunk> {
    let ids: number[] = [], operationBytes = 0, chunkNo = 0;
    const chunk = (members: number[]): Chunk => { const payload = serialize(members); return { collection: "files", chunkNo: chunkNo++, payload, digest: digest(payload), rows: members.length, bytes: Buffer.byteLength(payload) }; };
    for (const [index, group] of sorted.entries()) {
      const size = groupBytes[index];
      if (ids.length + group.length > WRITER_LIMITS.chunkRows ||
        envelopeBytes + operationBytes + size - 1 > WRITER_LIMITS.chunkBytes) {
        yield chunk(ids);
        ids = [];
        operationBytes = 0;
      }
      ids.push(...group);
      operationBytes += size;
    }
    if (ids.length) yield chunk(ids);
  }
  return { chunks: { [Symbol.iterator]: chunks }, counts, physicalCounts };
}
