// Exercises the real writer and loader without a database or network client.
// The fake projects SELECT columns and reads only the RPC's declared SQL keys,
// so neither half can hide the other's missing field mapping.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadStoredAnalysis } from "../lib/analysis/load.ts";
import { parseRepository } from "../lib/parser/index.ts";
import type { ParsedSymbol } from "../lib/parser/types.ts";
import { storeResult, storedCoverage } from "../lib/pipeline/store.ts";
import type { Database } from "../lib/supabase/database.types.ts";

type Row = Record<string, unknown>;
const analysis = { id: "symbol-analysis", organizationId: "symbol-org" };
const root = path.resolve(import.meta.dirname, "../fixtures/commonjs/repo");
const base = parseRepository(root);
const contents = new Map(base.files.map((f) => [f.path, readFileSync(path.join(root, f.path), "utf8")]));
const symbolColumns = ["name", "kind", "line", "exported", "end_line", "export_kind", "parameters", "return_type", "signature", "documentation"];

const symbols: ParsedSymbol[] = [
  {
    file: "math.js", name: "full", kind: "function", line: 2, exported: true,
    endLine: 3, exportKind: "named", parameters: [{ name: "value", type: "number" }],
    returnType: "number", signature: "full(value: number): number", documentation: "Adds a value.",
  },
  {
    file: "index.js", name: "empty", kind: "function", line: 4, exported: false,
    endLine: 7, exportKind: "none", parameters: [], returnType: "", signature: "", documentation: "",
  },
  { file: "index.js", name: "legacy", kind: "function", line: 1, exported: false },
  { file: "math.js", name: "defaultExport", kind: "function", line: 1, exported: true, exportKind: "default", isPublicApi: true },
];

// Independent expected wire records, not a call to the production mapping.
const expectedPayload = [
  {
    file: "math.js", name: "full", kind: "function", line: 2, exported: true,
    end_line: 3, export_kind: "named", parameters: [{ name: "value", type: "number" }],
    return_type: "number", signature: "full(value: number): number", documentation: "Adds a value.",
  },
  {
    file: "index.js", name: "empty", kind: "function", line: 4, exported: false,
    end_line: 7, export_kind: "none", parameters: [], return_type: "", signature: "", documentation: "",
  },
  { file: "index.js", name: "legacy", kind: "function", line: 1, exported: false },
  { file: "math.js", name: "defaultExport", kind: "function", line: 1, exported: true, export_kind: "default" },
];

class MemoryDb {
  tables = new Map<string, Row[]>([
    ["files", base.files.map((f, i) => ({
      id: `file-${i}`, path: f.path, module: f.module, lines: f.lines, bytes: f.bytes,
      hash: f.hash, fan_in: f.fanIn, fan_out: f.fanOut, reached_by: f.reachedBy,
      exports: f.exports, skip_reason: null, skip_detail: null, file_roles: [],
    }))],
    ["symbols", []], ["edges", []], ["routes", []], ["manifests", []],
    ["dependencies", []], ["config_references", []], ["entry_points", []],
  ]);
  payloads: Row[] = [];
  failRpc = false;
  failRead = false;

  from(table: string) {
    if (table === "analyses") return { select: () => ({ eq: () => ({ maybeSingle: () => ({
      data: { id: analysis.id, organization_id: analysis.organizationId, status: "complete", active_publication_id: null },
      error: null,
    }) }) }) };
    assert(this.tables.has(table) || table === "file_contents", `unexpected table ${table}`);
    return {
      // Writes outside symbols are acknowledged only: their persistence is
      // covered by existing suites. No real client is constructed here.
      delete: () => ({ eq: () => ({ error: null }) }),
      insert: () => ({ error: null }),
      upsert: () => ({ error: null }),
      select: (columns: string) => {
        const filters = new Map<string, string>();
        const query = {
          eq: (key: string, value: string) => { filters.set(key, value); return query; },
          order: () => query,
          range: (from: number, to: number) => {
            assert.equal(filters.get("analysis_id"), analysis.id);
            if (table === "symbols" && this.failRead) return { data: null, error: { message: "symbol read refused" } };
            const rows = this.tables.get(table)!;
            const selected = table === "symbols"
              ? rows.map((row) => Object.fromEntries(columns.split(",").map((key) => [key.trim(), row[key.trim()]])))
              : rows;
            return { data: selected.slice(from, to + 1), error: null };
          },
        };
        return query;
      },
    };
  }

  rpc(name: string, args: Row) {
    if (name !== "insert_symbols") return { error: null };
    this.payloads.push(structuredClone(args));
    if (this.failRpc) return { error: { message: "symbol write refused" } };
    assert.equal(args.p_analysis_id, analysis.id);
    assert(Array.isArray(args.p_symbols));
    for (const payload of args.p_symbols as Row[]) {
      const file = this.tables.get("files")!.find((row) => row.path === payload.file);
      assert(file, `symbol file missing: ${payload.file}`);
      this.tables.get("symbols")!.push({
        file_id: file.id,
        ...Object.fromEntries(symbolColumns.map((column) => [column, payload[column] ?? null])),
      });
    }
    return { error: null };
  }

  client(): SupabaseClient<Database> {
    // The only type boundary is the deliberately limited in-memory protocol.
    return this as unknown as SupabaseClient<Database>;
  }
}

function resultWith(input: ParsedSymbol[] = symbols) {
  return { ...base, symbols: input };
}

function load(db: MemoryDb) {
  return loadStoredAnalysis(db.client(), {
    id: analysis.id, label: root, projects: base.projects, coverage: storedCoverage(base.coverage),
  });
}

function seedSymbols(db: MemoryDb) {
  // Seed independently of the writer to catch reader bugs on their own.
  db.tables.set("symbols", expectedPayload.map(({ file, ...fields }) => ({
    file_id: db.tables.get("files")!.find((row) => row.path === file)!.id,
    ...Object.fromEntries(symbolColumns.map((column) => [column, (fields as Row)[column] ?? null])),
  })));
}

let passed = 0;
let failed = 0;
async function test(name: string, run: () => Promise<void>) {
  try {
    await run();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function main() {
  await test("exact RPC payload maps enrichment and omits absent and deferred fields", async () => {
    const db = new MemoryDb();
    await storeResult(db.client(), analysis, resultWith(), contents);
    assert.deepEqual(db.payloads, [{ p_analysis_id: analysis.id, p_symbols: expectedPayload }]);
  });

  await test("loader restores enrichment, empty values, file paths and sorted symbols", async () => {
    const db = new MemoryDb();
    seedSymbols(db);
    const { result, modelRoles } = await load(db);
    const expected = symbols.map(({ isPublicApi: deferred, ...symbol }) => {
      void deferred;
      return symbol;
    }).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    assert.deepEqual(result.symbols, expected);
    assert.equal(result.schemaVersion, 7);
    assert.deepEqual(modelRoles, {});
  });

  await test("unmanaged loader preserves its historical model role projection", async () => {
    const db = new MemoryDb();
    db.tables.get("files")!.find(row => row.path === "math.js")!.file_roles = [{ role: "util", source: "model" }];
    const { result, modelRoles } = await load(db);
    assert.deepEqual(modelRoles, { "math.js": "util" });
    assert.equal(result.files.find(file => file.path === "math.js")?.role, null);
  });

  await test("legacy database nulls become absent optional properties", async () => {
    const db = new MemoryDb();
    seedSymbols(db);
    const { result } = await load(db);
    const legacy = result.symbols.find((symbol) => symbol.name === "legacy")!;
    assert.deepEqual(legacy, symbols[2]);
    for (const key of ["endLine", "exportKind", "parameters", "returnType", "signature", "documentation", "isPublicApi"]) {
      assert.equal(Object.hasOwn(legacy, key), false, key);
    }
  });

  await test("writer-to-loader round trip preserves every persisted symbol field", async () => {
    const db = new MemoryDb();
    const input = symbols.slice(0, 3);
    await storeResult(db.client(), analysis, resultWith(input), contents);
    const { result } = await load(db);
    assert.deepEqual(result.symbols, [...input].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line));
  });

  await test("symbol chunks preserve payload order and analysis identity", async () => {
    const db = new MemoryDb();
    const input = Array.from({ length: 2001 }, (_, i) => ({ ...symbols[0], name: `symbol${i}` }));
    await storeResult(db.client(), analysis, resultWith(input), contents);
    assert.equal(db.payloads.length, 2);
    assert.deepEqual(db.payloads.map((p) => p.p_analysis_id), [analysis.id, analysis.id]);
    const rows = db.payloads.flatMap((p) => p.p_symbols as Row[]);
    assert.equal(rows.length, input.length);
    rows.forEach((row, i) => assert.deepEqual(row, { ...expectedPayload[0], name: input[i].name }));
    assert.equal((db.payloads[0].p_symbols as Row[]).length, 2000);
    assert.equal((db.payloads[1].p_symbols as Row[]).length, 1);
  });

  await test("symbol RPC failures propagate", async () => {
    const db = new MemoryDb();
    db.failRpc = true;
    await assert.rejects(storeResult(db.client(), analysis, resultWith(), contents), /Storing symbols failed: symbol write refused/);
  });

  await test("symbol read failures propagate", async () => {
    const db = new MemoryDb();
    db.failRead = true;
    await assert.rejects(load(db), /Reading the stored analysis failed: symbol read refused/);
  });

  await test("invalid stored enrichment still fails contract validation", async () => {
    const db = new MemoryDb();
    seedSymbols(db);
    db.tables.get("symbols")![0].parameters = [{ name: "invalid", type: null }];
    await assert.rejects(load(db), /Invalid parse output.*parameters\[0\].type/);
  });

  console.log(`Symbol persistence: ${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
