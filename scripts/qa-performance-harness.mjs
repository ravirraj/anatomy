// Only the app/auth/storage boundaries are mocked. Retrieval, packing,
// evidence caching, provider HTTP/streaming and citation checks run real code.
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import { createServer } from "node:http";

export function matchesEdgeFocus(expression,row) {
  const groups=[...expression.matchAll(/(source_file_id|target_file_id)\.in\.\(([-a-zA-Z0-9_,]+)\)/g)];
  if(groups.length!==2||groups.map(g=>g[0]).join(',')!==expression)throw Error('Unsupported offline edge filter');
  return groups.some(g=>g[2].split(',').includes(row[g[1]]));
}

export async function qaHarness(root = process.cwd(), options = {}) {
  const configuredGeneration = options.generation === 'configured';
  if (configuredGeneration && process.env.STAGE3D_LIVE_GENERATION !== 'free-tier-authorized') {
    throw new Error('Configured generation requires explicit free-tier evaluation authorization');
  }
  const state = { userId: "user-a", orgId: "org-a", allowed: true, publication: "pub-a", roles: {},
    queries: 0, counts: {}, servingLoads: 0, providerCalls: 0, failProvider: false, finish: "stop",
    failTable: "", timings: [], queryDelayMs: 1, cold: true, onQuery: () => {}, mutateServing: undefined };
  globalThis.__qaPerformanceHarness = state;
  const moduleSource = body => `const h=globalThis.__qaPerformanceHarness; ${body}`;
  const mocks = new Map([
    ["server-only", "export {}"],
    ["@clerk/nextjs/server", moduleSource("export const auth=async()=>({userId:h.allowed?h.userId:null,orgId:h.allowed?h.orgId:null});")],
    ["lib/supabase/server.ts", moduleSource("export const createServerSupabase=async(o)=>{h.onQuery=o?.onQuery??(()=>{});return h.db;};")],
    ["lib/supabase/cache.ts", moduleSource("export const createAiCache=(_db,org)=>h.cache(org);")],
    ["lib/analysis/serving.ts", moduleSource(`
      export class AnalysisLoadError extends Error { constructor(code){super(code);this.code=code;} }
      export const servingPublicationCache={};
      export const tryBuildServingSnapshot=()=>undefined;
      export const resolveAnalysisPointer=async()=>{await h.query('pointer');if(!h.allowed)throw new AnalysisLoadError('unauthorized');return {kind:'managed',organizationId:h.orgId,analysisId:'analysis-a',publicationId:h.publication};};
      export const loadServingAnalysis=async()=>{h.servingLoads++;await h.query('serving');await h.query('annotations');await h.query('serving-recheck');if(!h.allowed)throw new AnalysisLoadError('unauthorized');h.mutateServing?.();return structuredClone({result:h.parsed,modelRoles:h.roles,...(h.servingSemantics?{semantics:h.servingSemantics}:{})});};
    `)],
  ]);
  if (options.cachedSemanticTransport) mocks.set('lib/embeddings/query.ts', moduleSource(`
    export * from 'stage3d:real-semantic';
    import {createSemanticRequest as original} from 'stage3d:real-semantic';
    export const createSemanticRequest=(...args)=>h.semanticRequest(original,...args);
  `));
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'stage3d:real-semantic') return {url:pathToFileURL(path.join(root,'lib/embeddings/query.ts')).href+'?stage3d-real',shortCircuit:true};
      if (mocks.has(specifier)) return { url: "data:text/javascript," + encodeURIComponent(mocks.get(specifier)), shortCircuit: true };
      if (specifier.startsWith("@/")) {
        const target = path.join(root, specifier.slice(2));
        for (const suffix of [".ts", ".tsx", "/index.ts"]) if (existsSync(target + suffix)) {
          const relative = path.relative(root, target + suffix).replaceAll("\\", "/");
          return { url: mocks.has(relative) ? "data:text/javascript," + encodeURIComponent(mocks.get(relative)) : pathToFileURL(target + suffix).href, shortCircuit: true };
        }
      }
      const resolved = next(specifier, context);
      if (resolved.url.startsWith("file:")) {
        const relative = path.relative(root, fileURLToPath(resolved.url)).replaceAll("\\", "/");
        if (mocks.has(relative)) return { url: "data:text/javascript," + encodeURIComponent(mocks.get(relative)), shortCircuit: true };
      }
      return resolved;
    },
  });
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", chunk => body += chunk);
    req.on("end", async () => {
      state.providerCalls++;
      const input = JSON.parse(body);
      await new Promise(resolve => setTimeout(resolve, 3));
      if (state.failProvider) { res.writeHead(429, { "content-type": "application/json" }); res.end('{"error":{"message":"Mock quota","code":"insufficient_quota"}}'); return; }
      const match = input.messages.at(-1).content.match(/--- File: (.+?) \(lines (\d+)-/);
      const text = match ? `See \`${match[1]}:${match[2]}\`.` : "No source citation.";
      if (input.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}\n\n`);
        res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: state.finish }] })}\n\ndata: [DONE]\n\n`);
      } else {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: state.finish }] }));
      }
    });
  });
  if (!configuredGeneration) {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    process.env.AI_API_KEY = "local-test";
    process.env.AI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
    process.env.AI_MODEL_QUESTION = "mock-question";
  }
  process.env.LANGSMITH_TRACING = "false";
  const { parseRepository } = await import(pathToFileURL(path.join(root, "lib/parser/index.ts")));
  const repo = path.join(root, "fixtures/class-methods/repo");
  state.parsed = parseRepository(repo);
  const owner = () => ({ organization_id: state.orgId, analysis_id: "analysis-a", publication_id: state.publication });
  const files = state.parsed.files.map((f, i) => ({ ...f, id: `file-${i}`, ...owner(),
    content_status: "stored", skip_reason: null, file_roles: f.role ? [{ role: f.role, source: "convention" }] : [],
    analysis: { commit_sha: "revision-a", project: { repo_owner: "mock", repo_name: "fixture" } } }));
  const byPath = new Map(files.map(f => [f.path, f]));
  state.tables = {
    files,
    symbols: state.parsed.symbols.map(s => ({ ...s, ...owner(), file_id: byPath.get(s.file).id, end_line: s.endLine })),
    routes: state.parsed.routes.map(r => ({ ...r, ...owner(), file_id: byPath.get(r.file).id, path: r.pattern })),
    edges: state.parsed.edges.map(e => ({ ...e, ...owner(), source_file_id: byPath.get(e.source).id, target_file_id: byPath.get(e.target).id })),
    file_contents: files.map(f => ({ organization_id: state.orgId, content_hash: f.hash,
      payload: readFileSync(path.join(repo, f.path)), size: f.bytes })),
  };
  state.query = async table => {
    state.queries++; state.counts[table] = (state.counts[table] ?? 0) + 1; state.onQuery();
    await new Promise(resolve => setTimeout(resolve, state.queryDelayMs));
  };
  state.db = {
    rpc: async () => { await state.query("publication-rpc"); return { data: { organizationId: state.orgId, analysisId: "analysis-a", publicationId: state.publication, attempt: 1, freezeToken: "f".repeat(64) }, error: null }; },
    from(table) { return { select() {
      const filters = []; let range, ordered;
      const read = async single => {
        await state.query(table);
        const injected = state.beforeRead?.({ table, single });
        if (injected) return injected;
        if (!state.allowed || state.failTable === table) return { data: null, error: { message: "Mock read denied" } };
        const identity = { id: "analysis-a", organization_id: state.orgId, status: "complete", active_publication_id: state.publication,
          commit_sha: state.revision ?? "revision-a", started_at: "start", finished_at: "finish" };
        let rows = (table === "analyses" ? [identity] : state.tables[table] ?? []).filter(row => filters.every(f => f(row)));
        const count = rows.length;
        if (ordered) rows = [...rows].sort((a, b) => String(a[ordered]).localeCompare(String(b[ordered])));
        if (range) rows = rows.slice(range[0], range[1] + 1);
        return { data: single ? rows[0] ?? null : rows, count, error: null };
      };
      const query = {
        eq(key, value) { filters.push(row => row[key] === value); return query; },
        is(key, value) { return query.eq(key, value); },
        in(key, values) { filters.push(row => values.includes(row[key])); return query; },
        or(expression) { if(options.strictEdgeFocus){if(table!=="edges")throw Error("Unexpected offline OR filter");filters.push(row=>matchesEdgeFocus(expression,row));}return query; },
        order(key) { ordered = key; return query; },
        range(from, to) { range = [from, to]; return query; },
        maybeSingle: () => read(true), single: () => read(true), then(resolve, reject) { return read(false).then(resolve, reject); },
      }; return query;
    } }; },
  };
  const cache = new Map();
  state.cache = org => ({
    read: async key => { await state.query("answer-cache"); return cache.get(org + key) ?? null; },
    write: async ({ key, body }) => { await state.query("answer-cache-write"); cache.set(org + key, body); },
    delete: async key => { cache.delete(org + key); },
  });
  state.persisted = cache;
  const service = await import(pathToFileURL(path.join(root, "lib/analysis/answer-question.ts")));
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args) => { if (args[0] === "[Q&A Metrics]") state.timings.push(JSON.parse(args[1])); };
  console.error = () => {};
  return { state, service, importModule: relative => import(pathToFileURL(path.join(root, relative))), async ask(question, observer = {}) {
    state.queries = 0; state.counts = {}; state.servingLoads = 0; state.timings = [];
    const calls = state.providerCalls, start = performance.now();
    const result = await service.answerRepositoryQuestion("analysis-a", question, state.publication, observer);
    return { result, ms: performance.now() - start, queries: state.queries, counts: { ...state.counts },
      providerCalls: state.providerCalls - calls, stages: state.timings.at(-1) };
  }, log: originalLog, close() { console.log = originalLog; console.error = originalError; if(server.listening){server.closeAllConnections();server.close();} } };
}
