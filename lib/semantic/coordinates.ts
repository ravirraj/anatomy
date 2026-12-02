import { createHash } from "node:crypto";
import { validateId } from "./identity.ts";
import { fail, hash, repositoryPath, safeInteger } from "./safety.ts";
import type { Position, SourceFile, Span } from "./types.ts";

export type SourceIndex = { readonly source: Readonly<SourceFile>; positionAt(offset: number): Position; span(start: number, end: number): Span; validate(span: Span, at?: string): void };
export function validateSpanBounds(span: Span, source: SourceFile, at = "$span"): void {
  validateId(span.source, "source", at); if (span.source !== source.id) fail(at, "span source mismatch");
  const start = safeInteger(span.startByte, at), end = safeInteger(span.endByte, at);
  if (end < start || end > safeInteger(source.bytes, at)) fail(at, "range outside source or reversed");
  for (const p of [span.start, span.end]) {
    safeInteger(p.line, at, 1); safeInteger(p.column, at);
  }
  if (span.end.line < span.start.line || (span.end.line === span.start.line && span.end.column - span.start.column !== end - start) ||
      (start === end && (span.start.line !== span.end.line || span.start.column !== span.end.column)) ||
      span.end.line - span.start.line > end - start || span.start.column > start || span.end.column > end ||
      (span.start.line === 1 && span.start.column !== start) || (span.end.line === 1 && span.end.column !== end)) fail(at, "inconsistent physical coordinates");
}
export function createSourceIndex(source: SourceFile, raw: Uint8Array): SourceIndex {
  validateId(source.id, "source"); repositoryPath(source.path); hash(source.sha256, "$source.sha256"); safeInteger(source.bytes, "$source.bytes");
  const bytes = Uint8Array.from(raw);
  if (bytes.length !== source.bytes || createHash("sha256").update(bytes).digest("hex") !== source.sha256) fail("$source", "raw source size/hash mismatch");
  try { new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); } catch { fail("$source", "invalid UTF-8"); }
  const starts = [0]; for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) starts.push(i + 1);
  const header = Object.freeze({ ...source });
  const positionAt = (offset: number): Position => {
    safeInteger(offset, "$offset");
    if (offset > bytes.length || (offset < bytes.length && (bytes[offset] & 0xc0) === 0x80)) fail("$offset", "offset outside source or splitting UTF-8");
    let low = 0, high = starts.length;
    while (low + 1 < high) { const mid = (low + high) >>> 1; if (starts[mid] <= offset) low = mid; else high = mid; }
    return { line: low + 1, column: offset - starts[low] };
  };
  return {
    source: header, positionAt,
    span(startByte, endByte) {
      const span = { source: header.id, startByte, endByte, start: positionAt(startByte), end: positionAt(endByte) };
      validateSpanBounds(span, header); return span;
    },
    validate(span, at = "$span") {
      validateSpanBounds(span, header, at);
      for (const [offset, actual] of [[span.startByte, span.start], [span.endByte, span.end]] as const) {
        const expected = positionAt(offset);
        if (actual.line !== expected.line || actual.column !== expected.column) fail(at, "line/column disagree with raw bytes");
      }
    },
  };
}
