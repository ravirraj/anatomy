// Constants and helpers both fixture scripts share: scripts/test-fixtures.ts
// (the regression suite) and scripts/accuracy-fixtures.ts (the accuracy
// evaluation). Nothing here runs either suite.

import path from "node:path";
import { readFileSync } from "node:fs";
import { deserializeParseResult, serializeParseResult } from "../lib/parser/contract.ts";
import type { ParseResult } from "../lib/parser/types.ts";

/** Where the corpus lives: fixtures/<name>/repo plus fixtures/<name>/expected.json. */
export const FIXTURES = path.resolve(import.meta.dirname, "..", "fixtures");

const ROOT_PLACEHOLDER = "<repo>";
const ABSOLUTE_PATH_FIELD = /("absolutePath": )("(?:[^"\\]|\\.)*")/g;

/**
 * The parser's own serialized output for a result, with the absolute root
 * replaced by a placeholder, so an expected file is machine-independent.
 */
export function baseline(result: ParseResult): string {
  const text = serializeParseResult(result);
  return text.replace(JSON.stringify(result.root), JSON.stringify(ROOT_PLACEHOLDER))
    .replace(ABSOLUTE_PATH_FIELD, (_, field: string, value: string) => {
      const absolute = JSON.parse(value) as string;
      const relative = path.relative(result.root, absolute);
      if (!path.isAbsolute(absolute) || relative.startsWith("..") || path.isAbsolute(relative)) return field + value;
      return field + JSON.stringify(`${ROOT_PLACEHOLDER}/${relative.split(path.sep).join("/")}`);
    });
}

/**
 * Git may hold an expected file with CRLF line endings (core.autocrlf), so it
 * is read back normalised to LF before it is compared: the parser's output is
 * LF, and a line-ending difference is not a parser change.
 */
export function readBaseline(expectedPath: string): string {
  const fixture = path.basename(path.dirname(expectedPath));
  const prefix = `/fixtures/${fixture}/repo/`;
  return readFileSync(expectedPath, "utf8").replace(/\r\n/g, "\n")
    .replace(ABSOLUTE_PATH_FIELD, (_, field: string, value: string) => {
      const absolute = (JSON.parse(value) as string).replaceAll("\\", "/");
      const index = absolute.lastIndexOf(prefix);
      if (index === -1 || (!absolute.startsWith("/") && !/^[A-Za-z]:\//.test(absolute))) return field + value;
      return field + JSON.stringify(`${ROOT_PLACEHOLDER}/${absolute.slice(index + prefix.length)}`);
    });
}

/** A baseline expanded back to an absolute root, and checkable by the contract. */
export function expandBaseline(text: string): ParseResult {
  const expanded = text.replace(JSON.stringify(ROOT_PLACEHOLDER), JSON.stringify(FIXTURES));
  return deserializeParseResult(expanded);
}

export { ROOT_PLACEHOLDER };
