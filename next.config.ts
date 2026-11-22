import type { NextConfig } from "next";
import { assertEnv } from "./lib/env";

assertEnv();

const nextConfig: NextConfig = {
  serverExternalPackages: ["web-tree-sitter"],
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
    ],
  },
};

export default nextConfig;
