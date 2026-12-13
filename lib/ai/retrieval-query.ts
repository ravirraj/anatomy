/**
 * Generic action verbs from the planner ("implement", "handle", …) name what
 * the asker wants done, not something to find evidence about. They still
 * match code, but a window that matched *only* through a generic verb pays
 * this demotion so verb-named files can never outrank concept evidence.
 */
export const GENERIC_PENALTY = 25;
/** HTTP methods the query may spell out explicitly, in upper case only. */
export const EXPLICIT_HTTP_METHODS = /\b(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|ALL)\b/g;
/**
 * What a route seed loses when the query names an explicit HTTP method the
 * route wasn't registered with. Mirrors the 50 the method match is worth, so
 * a wrong-method route never ranks as high as the right-method route for the
 * same path. Route-stage only; queries without an explicit method never
 * demote.
 */
export const ROUTE_METHOD_MISMATCH_PENALTY = 50;
/**
 * Query concepts that ask where execution begins. This is a closed concept
 * list, not a growing synonym table: each word names the *structural* idea of
 * a program's beginning (starting, booting, initialising, entry points), the
 * same way PACKAGING_TERMS names declared facts. Deliberately absent:
 * "run"/"runs"/"running" are generic action verbs (GENERIC_QUERY_WORDS demotes
 * them), and "main"/"cli"/"bin" name files or symbols on their own — a query
 * about either is served by the concept stages that match them, not by
 * promoting every declared entry.
 */
export const ENTRY_INTENT_WORDS = new Set([
  "start", "starts", "started", "starting", "startup",
  "boot", "boots", "booted", "booting", "bootstrap", "bootstraps", "bootstrapping",
  "launch", "launches", "launched", "launching",
  "init", "initialize", "initializes", "initialized", "initializing", "initialization",
  "initialise", "initialises", "initialised", "initialising", "initialisation",
  "entry", "entrypoint", "entrypoints",
]);
/**
 * How many distinct entry files one startup query may seed. The repository's
 * own declarations are the answer set; beyond a handful they stop being the
 * answer and start being noise in the budget.
 */
export const MAX_ENTRY_SEEDS = 4;
/**
 * Whether the query asks where execution begins. A token qualifies when the
 * word itself, one of its identifier subtokens ("reInitialize" -> "initialize")
 * or one of its concept variants ("initializing" -> "initialize") is on the
 * concept list.
 */
export function queryAsksForEntryPoints(tokens: readonly string[]): boolean {
  for (const token of tokens) {
    if (ENTRY_INTENT_WORDS.has(token))
      return true;
    if (identifierSubtokens(token).some((sub) => ENTRY_INTENT_WORDS.has(sub)))
      return true;
    if (tokenVariants(token).some((v) => ENTRY_INTENT_WORDS.has(v.text)))
      return true;
  }
  return false;
}
// Common English question words and stop-words to exclude from seed token matching
export const STOP_WORDS = new Set([
  "a", "about", "across", "all", "an", "and", "any", "are", "as", "at",
  "be", "between", "both", "but", "by", "can", "do", "does", "each",
  "file", "files", "for", "from", "get", "has", "have", "how",
  "in", "is", "it", "its", "locate", "located", "make", "of", "on", "or", "over",
  "show", "tell", "that", "the", "their", "there", "this", "through",
  "to", "under", "up", "use", "used", "uses", "using",
  "what", "when", "where", "which", "who", "why",
  "with", "work", "works",
]);
export const ONBOARDING_PATTERNS = [
  /\bexplain\b/i,
  /\boverview\b/i,
  /\barchitecture\b/i,
  /\bunderstand(?:ing)?\b/i,
  /\bcontribut(?:e|ing)\b/i,
  /\bonboard(?:ing)?\b/i,
  /\bhow to start\b/i,
  /\bget started\b/i,
  /\bwalkthrough\b/i,
  /\bstructure\b/i,
  /\bcodebase\b/i,
  /\brepository\b/i,
  /\brepo\b/i,
];
export function isOnboardingQuery(query: string): boolean {
  return ONBOARDING_PATTERNS.some((p) => p.test(query));
}
// --- Concept-aware query expansion ---------------------------------------
// A question names a *concept* ("authentication", "errors", "the database");
// the code names *implementations* ("AuthService", "verifyJWT", "connectDB").
// Retrieval closes that gap with three general mechanisms, in this order of
// strength: light suffix stemming, bidirectional subtoken matching against
// symbol names and path segments, and one small glossary of generic
// engineering vocabulary (abbreviations and concept clusters). None of it is
// question-specific: the same table serves "how are errors handled?" as
// "how does authentication work?".
// Longest-first so "authentication" strips "ication", not "ation".
export const STEM_SUFFIXES = [
  "ication", "ization", "isation", "ation", "ition", "tion", "sion", "ion",
  "ities", "ility", "ing", "ies", "ied", "ed", "es", "s",
];
// Verbal derivations that form distinct-but-related words ("-ate", "-ize",
// "-ise"): "authenticate" ~ "authentication", "authorize" ~ "authorization".
// Used only in word-family checks, never for stemming.
export const DERIVATIONAL_SUFFIXES = new Set(["ate", "ize", "ise"]);
export const COMMON_INFLECTIONS = new Set([
  ...STEM_SUFFIXES,
  ...DERIVATIONAL_SUFFIXES,
  "d", "s", "r", "e", "ed", "es", "er", "ing", "ly", "al", "en", "or",
]);
/**
 * Tails accepted when one word ends where the other continues
 * (sameFamily's one-sided branch). Deliberately stricter than
 * COMMON_INFLECTIONS: a loose 2-char tail ("or" of word-author, "er" of
 * scheduler) is a different word, not an inflection of the consumed stem,
 * so "auth"~"author" must never family-match. Plurals, past tense,
 * gerunds and their stem-round forms are the whole set.
 */
export const ONE_SIDED_INFLECTIONS = new Set(["s", "d", "es", "ed", "ing", "ies", "ied"]);
// Glossary values are alternative names for the same concept, read
// symmetrically at lookup time. Kept deliberately small and generic —
// it is vocabulary the *concept space* provides, not repository knowledge.
export const GLOSSARY: Record<string, string[]> = {
  auth: ["authentication", "authorization", "login", "register", "session", "token", "signup", "oauth", "permission", "password"],
  authentication: ["auth", "login", "register", "session", "token", "jwt", "oauth", "password"],
  authorization: ["auth", "permission", "role", "authorize"],
  authorize: ["authorization", "permission", "role"],
  login: ["auth", "signin", "session"],
  signin: ["login", "auth"],
  logout: ["login", "auth", "session"],
  logged: ["login", "session", "auth"],
  signup: ["auth", "register"],
  register: ["auth", "signup"],
  error: ["exception", "failure", "throw", "catch"],
  errors: ["error", "exception", "failure", "throw", "catch"],
  exception: ["error", "throw", "catch"],
  handling: ["handler", "catch", "middleware"],
  upload: ["multipart", "attachment", "formdata", "storage"],
  uploads: ["upload", "multipart"],
  database: ["db", "connection", "migration"],
  db: ["database"],
  model: ["schema", "entity", "table"],
  schema: ["model", "migration"],
  config: ["configuration", "environment", "env"],
  configuration: ["config", "env"],
  cors: ["origin", "policy"],
  client: ["frontend", "browser", "ui"],
  frontend: ["client", "ui"],
  backend: ["server", "api"],
  server: ["backend", "api"],
  token: ["jwt", "session"],
  jwt: ["token", "auth"],
  cookie: ["session", "token"],
  cookies: ["cookie", "session"],
  redis: ["cache", "store"],
  cache: ["redis", "store"],
  queue: ["job", "worker", "background"],
  webhooks: ["webhook", "event"],
  sdk: ["client", "package", "packages", "library"],
  dependencies: ["dependency", "manifest", "package"],
  dependency: ["dependencies", "manifest", "package"],
  package: ["packages", "manifest"],
  packages: ["package", "workspace"],
  manifest: ["manifests", "cargo", "pyproject", "dependencies"],
  manifests: ["manifest", "cargo", "pyproject", "dependencies"],
  requirements: ["requirement", "manifest"],
  requirement: ["requirements", "manifest"],
  workspace: ["workspaces", "pnpm", "packages", "monorepo"],
  workspaces: ["workspace", "pnpm", "packages", "monorepo"],
};
// Role seeding hints: a query word that names an architecture concept maps to
// the pipe's recorded role for it. Every role listed here is one the parser
// can actually produce (lib/roles.ts) or a persisted legacy value legacy
// stored analyses may still carry (see FRONTEND_ROLES). One entry per role:
// the same file must never be pushed twice for the same hint words. Words are
// kept conservative — only words that name the architecture concept itself,
// so unrelated files cannot be seeded by accident.
export const ROLE_HINTS: {
  words: string[];
  role: string;
}[] = [
    { words: ["model", "schema", "database", "db", "query"], role: "model" },
    { words: ["route", "router", "endpoint", "api"], role: "router" },
    { words: ["page", "route"], role: "page-route" },
    { words: ["endpoint", "api"], role: "api-endpoint" },
    { words: ["action"], role: "server-action" },
    { words: ["middleware"], role: "middleware" },
    { words: ["controller", "handler"], role: "controller" },
    { words: ["resolver"], role: "resolver" },
    { words: ["gateway"], role: "gateway" },
    { words: ["guard", "authorization"], role: "guard" },
    { words: ["interceptor"], role: "interceptor" },
    { words: ["service"], role: "service" },
    { words: ["module"], role: "module" },
    { words: ["entity"], role: "entity" },
    { words: ["dto"], role: "dto" },
    { words: ["repository"], role: "repository" },
    { words: ["component", "widget"], role: "component" },
    // The client-side state words ("store", "state") name the hook layer in the
    // taxonomy — the taxonomy has no "store" role.
    { words: ["hook", "state", "store"], role: "hook" },
    { words: ["layout"], role: "layout" },
    { words: ["config", "configuration", "env"], role: "config" },
  ];
// Roles whose carriers behave like frontend files for the CLI-execution decay:
// rule-based UI and presentation code, plus the persisted legacy value for
// analyses stored under an older taxonomy ("frontend" is no longer producible).
export const FRONTEND_ROLES = new Set(["component", "hook", "layout", "route-ui", "frontend"]);
/**
 * Splits an identifier into case/separator subtokens:
 * "verifyJWT" -> ["verify","jwt"], "AuthService" -> ["auth","service"],
 * "error_handler" -> ["error","handler"].
 */
export function identifierSubtokens(name: string): string[] {
  const spaced = name
    .replace(/[^A-Za-z0-9]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase();
  return spaced.split(/\s+/).filter((p) => p.length > 0);
}
export const stemOf = (word: string): string | undefined => {
  for (const suffix of STEM_SUFFIXES) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 4) {
      return word.slice(0, -suffix.length);
    }
  }
  return undefined;
};
export type TokenVariant = {
  text: string;
  kind: "original" | "stem" | "glossary" | "qualified-part";
};
/**
 * File extensions that mark a dot/slash token as a *file path* rather than a
 * qualified identifier ("route.ts", "package.json", "core/Cargo.toml"). Such
 * tokens stay whole: explicit path matching already handles real file lookups,
 * and decomposing them would turn an extension into a generic segment
 * ("ts", "json") that matches unrelated files.
 */
export const FILE_EXTENSIONS = new Set([
  "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "json", "yaml", "yml",
  "toml", "mod", "txt", "md", "css", "html", "env", "lock", "py", "go", "rs",
  "sh", "h", "c", "cpp", "java", "rb", "php", "vue", "svelte", "sum",
]);
/**
 * Components of a qualified identifier: "auth.service.verify" -> ["auth",
 * "service", "verify"], "AuthService.verify" -> the same three (camel and
 * separator boundaries unify through identifierSubtokens). Returns nothing
 * for plain tokens, for file-path tokens (extension last segment), and drops
 * extension-shaped or stop-word segments so no generic fragment leaks in.
 *
 * Slash tokens deliberately do not decompose: in JavaScript/TS repositories a
 * slash token ("monorepo/web", "auth/session") names a *path*, and the path
 * seeding stage already matches those through filename and directory
 * segments. Decomposing them turned directory words into concept matches and
 * flooded QA-07-style path queries with unrelated windows (regression caught
 * by the frozen golden baseline), so component variants are scoped to the
 * dotted qualified-identifier form.
 */
export function qualifiedTokenParts(token: string): string[] {
  if (!token.includes("."))
    return [];
  const lastSegment = token.split(/[./]/).pop() ?? "";
  if (FILE_EXTENSIONS.has(lastSegment))
    return [];
  return identifierSubtokens(token).filter((part) => part.length >= 3 && !STOP_WORDS.has(part) && !FILE_EXTENSIONS.has(part));
}
/**
 * Expands one query token into its concept variants: the token itself first
 * (exact matches score highest), then its stem, then glossary synonyms, then
 * — for qualified identifiers only — the separator-delimited components.
 * Each variant carries its kind so matches can be penalised by how far the
 * variant had to travel from the user's own wording. Component variants are
 * penalised at the glossary tier (KIND_PENALTY): a component is literally the
 * user's vocabulary, but it is only a *part* of what they named, so it must
 * never outrank a match made through the exact token.
 */
export function tokenVariants(token: string): TokenVariant[] {
  const out: TokenVariant[] = [{ text: token, kind: "original" }];
  const seen = new Set([token]);
  const stem = stemOf(token);
  if (stem !== undefined && !seen.has(stem)) {
    out.push({ text: stem, kind: "stem" });
    seen.add(stem);
  }
  for (const syn of GLOSSARY[token] ?? []) {
    if (!seen.has(syn)) {
      out.push({ text: syn, kind: "glossary" });
      seen.add(syn);
    }
  }
  for (const part of qualifiedTokenParts(token)) {
    if (!seen.has(part)) {
      out.push({ text: part, kind: "qualified-part" });
      seen.add(part);
    }
  }
  return out;
}
export const KIND_PENALTY: Record<TokenVariant["kind"], number> = {
  original: 0,
  stem: 6,
  glossary: 14,
  "qualified-part": 14,
};
/**
 * Two words may match through a shared prefix only when the leftover of the
 * longer word looks like an inflection of the same word — a stem suffix or a
 * 1-2 character tail (plural, truncation). This keeps word-family matching
 * while killing cross-concept leaks that plain "starts with" allowed:
 *
 *   "authentication" ~ "authenticate"  (remainder "ation")   ✓ same word
 *   "authorized"     ~ "authorize"     (remainder "d")       ✓ same word
 *   "authorize"      ~ "auth"          (remainder "orize")   ✗ different word
 *   "configuration"  ~ "config"        (remainder "uration") ✗ abbreviation —
 *      matched by the explicit glossary pair instead, so short forms stay
 *      deliberate vocabulary.
 */
/**
 * Word-family check through the shared stem. Two words relate when the text
 * they share is long enough to be a real stem and the leftovers on both
 * sides are inflectional shapes (stem suffixes in either language style,
 * verbal derivations like -ate/-ize, or a 1-2 character tail such as a
 * plural). What plain "starts with" allowed but this rejects:
 *
 *   "authentication" ~ "authenticate"  ("ation" / "ate")   ✓ one word family
 *   "authorized"     ~ "authorize"     ("d" / "")          ✓ one word family
 *   "authorize"      ~ "auth"          ("orize" / "")      ✗ different word
 *   "author"         ~ "auth"          ("or" / "")         ✗ different word
 *   "configuration"  ~ "config"        ("uration" / "")    ✗ abbreviation —
 *      handled by the explicit glossary pair, so short forms stay
 *      deliberate vocabulary, never accidental substrings.
 */
export function sameFamily(a: string, b: string): boolean {
  if (a === b)
    return true;
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared])
    shared++;
  if (shared < 4)
    return false;
  const ra = a.slice(shared);
  const rb = b.slice(shared);
  const tailFamily = (tail: string): boolean => tail.length === 0 ||
    COMMON_INFLECTIONS.has(tail) ||
    (tail.length >= 3 && COMMON_INFLECTIONS.has(tail.slice(1)));
  // Both sides keep a tail: each tail must look inflectional on its own.
  if (ra.length > 0 && rb.length > 0) {
    return tailFamily(ra) && tailFamily(rb);
  }
  // One word ends where the other continues: the extension must be a true
  // inflection of the consumed word — never a loose 1–3 char tail that
  // merely shares letters ("auth" extended by the word-author "or", or by
  // a loose agentive "r"/"er", is a different word). Agentive extensions
  // ("scheduler" of "schedule") drop out by design; exact and stem
  // variants still cover those lookups.
  const rest = ra.length > 0 ? ra : rb;
  return ONE_SIDED_INFLECTIONS.has(rest);
}
export const ENTRY_POINT_PATTERNS = [
  /(?:^|\/)(?:index|main|app|entry|cli|root|server)\.(?:tsx?|jsx?|mjs|cjs)$/i,
  /(?:^|\/)(?:page|layout)\.(?:tsx?|jsx?)$/i,
  /(?:^|\/)(?:route|router)\.(?:tsx?|jsx?)$/i,
  /(?:^|\/)(?:config|setup)\.(?:tsx?|jsx?|mjs|cjs)$/i,
];
/**
 * Normalizes query string and extracts candidate identifier tokens, path fragments,
 * and keywords across camelCase, snake_case, and kebab-case.
 */
export function extractQueryTokens(rawQuery: string): string[] {
  const query = rawQuery.trim();
  if (!query)
    return [];
  const tokens = new Set<string>();
  // Extract explicit path-like or dot-like tokens (e.g. "auth/session.ts", "lib/ai", "route.ts")
  const pathMatches = query.match(/[a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+/g) ?? [];
  for (const m of pathMatches) {
    const cleanPath = m.replace(/[.,:;!?]+$/, "");
    if (cleanPath)
      tokens.add(cleanPath.toLowerCase());
  }
  // Split into whitespace and punctuation separated words
  const words = query
    .replace(/[^\w\s\-./]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  for (const word of words) {
    const cleanWord = word.replace(/[.\-]+$/, "");
    const lower = cleanWord.toLowerCase();
    if (lower.length >= 2 && !STOP_WORDS.has(lower)) {
      tokens.add(lower);
    }
    // Split camelCase and PascalCase identifiers (e.g. "createAdminSupabase" -> "create", "admin", "supabase")
    const camelParts = cleanWord.replace(/([a-z])([A-Z])/g, "$1 $2").split(/\s+/);
    if (camelParts.length > 1) {
      for (const part of camelParts) {
        const pLower = part.toLowerCase();
        if (pLower.length >= 2 && !STOP_WORDS.has(pLower)) {
          tokens.add(pLower);
        }
      }
    }
    // Split snake_case and kebab-case identifiers (e.g. "auth_middleware" -> "auth", "middleware")
    const splitParts = cleanWord.split(/[-_]/);
    if (splitParts.length > 1) {
      for (const part of splitParts) {
        const pLower = part.toLowerCase();
        if (pLower.length >= 2 && !STOP_WORDS.has(pLower)) {
          tokens.add(pLower);
        }
      }
    }
  }
  return [...tokens];
}
