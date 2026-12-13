import type { NextConfig } from "next";
import { assertEnv } from "./lib/env";

assertEnv();

const nextConfig: NextConfig = {
  // Next already permits localhost. Docker is also accessed by literal loopback.
  allowedDevOrigins: ["127.0.0.1"],
  serverExternalPackages: ["web-tree-sitter", "pg"],
  // Parser path discovery can over-trace repository files. Quality labels and
  // offline evaluation helpers are never serving inputs.
  outputFileTracingExcludes: {
    "/*": [
      "./scripts/*hybrid-quality*.mjs", "./scripts/*hybrid-quality*.ts", "./scripts/fixtures/hybrid-quality-*.json",
      "./scripts/qa-performance-harness.mjs", "./scripts/embedding-lexical-evaluation.mjs",
    ],
  },
  // Future Node parser workers use module-relative assets. Keep this scope
  // literal and bounded: manifest-derived directory scans over-trace in Turbopack.
  outputFileTracingIncludes: {
    "/*": [
      "./lib/parser/package.json",
      "./lib/parser/tree-sitter/*.ts",
      "./lib/parser/tree-sitter/assets/*",
      "./node_modules/web-tree-sitter/package.json",
      "./node_modules/web-tree-sitter/LICENSE",
      "./node_modules/web-tree-sitter/web-tree-sitter.js",
      "./node_modules/web-tree-sitter/web-tree-sitter.cjs",
      "./node_modules/web-tree-sitter/web-tree-sitter.wasm",
      "./lib/db/publication-validator.ts",
      "./lib/semantic/*.ts",
      "./lib/parser/contract.ts",
      "./lib/parser/types.ts",
      "./lib/roles.ts",
      "./node_modules/pg/**/*",
      "./node_modules/.pnpm/pg@*/node_modules/pg/**/*",
      "./node_modules/.pnpm/pg-connection-string@*/node_modules/pg-connection-string/**/*",
      "./node_modules/.pnpm/pg-pool@*/node_modules/pg-pool/**/*",
      "./node_modules/.pnpm/pg-protocol@*/node_modules/pg-protocol/**/*",
      "./node_modules/.pnpm/pg-types@*/node_modules/pg-types/**/*",
      "./node_modules/.pnpm/pg-cloudflare@*/node_modules/pg-cloudflare/**/*",
      "./node_modules/.pnpm/pg-int8@*/node_modules/pg-int8/**/*",
      "./node_modules/.pnpm/pgpass@*/node_modules/pgpass/**/*",
      "./node_modules/.pnpm/postgres-array@*/node_modules/postgres-array/**/*",
      "./node_modules/.pnpm/postgres-bytea@*/node_modules/postgres-bytea/**/*",
      "./node_modules/.pnpm/postgres-date@*/node_modules/postgres-date/**/*",
      "./node_modules/.pnpm/postgres-interval@*/node_modules/postgres-interval/**/*",
      "./node_modules/.pnpm/split2@*/node_modules/split2/**/*",
      "./node_modules/.pnpm/xtend@*/node_modules/xtend/**/*",
    ],
  },
};

export default nextConfig;
