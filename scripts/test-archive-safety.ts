import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { Header, x as extract } from "tar";
import { isSafeArchiveEntry } from "../lib/pipeline/github.ts";

function tarEntry(headerFields: { path: string; type: "File" | "Directory" | "SymbolicLink" | "Link"; size?: number; linkpath?: string }, body?: Buffer): Buffer {
  const block = Buffer.alloc(512);
  const header = new Header(headerFields);
  header.encode(block, 0);
  if (!body || body.length === 0) return block;
  const pad = (512 - (body.length % 512)) % 512;
  return Buffer.concat([block, body, Buffer.alloc(pad)]);
}

test("isSafeArchiveEntry allows only regular files and directories", () => {
  assert.equal(isSafeArchiveEntry("repo/src/index.ts", { type: "File" }), true);
  assert.equal(isSafeArchiveEntry("repo/src", { type: "Directory" }), true);
  assert.equal(isSafeArchiveEntry("repo/evil-sym", { type: "SymbolicLink" }), false);
  assert.equal(isSafeArchiveEntry("repo/evil-hard", { type: "Link" }), false);
  assert.equal(isSafeArchiveEntry("repo/evil-fifo", { type: "FIFO" }), false);
  assert.equal(isSafeArchiveEntry("repo/evil-dev", { type: "CharacterDevice" }), false);
});

test("archive extraction skips symlinks and hardlinks when using isSafeArchiveEntry", async () => {
  const payload = Buffer.from("export const ok = true;\n");
  const tarBuffer = Buffer.concat([
    tarEntry({ path: "owner-repo-sha/src/", type: "Directory" }),
    tarEntry({ path: "owner-repo-sha/src/index.ts", type: "File", size: payload.length }, payload),
    tarEntry({ path: "owner-repo-sha/evil-sym", type: "SymbolicLink", linkpath: "../../outside" }),
    tarEntry({ path: "owner-repo-sha/evil-hard", type: "Link", linkpath: "../../outside" }),
    Buffer.alloc(1024),
  ]);
  const gzipped = gzipSync(tarBuffer);
  const dir = mkdtempSync(path.join(tmpdir(), "anatomy-archive-safety-"));
  try {
    await extract({ cwd: dir, strip: 1, input: gzipped, filter: isSafeArchiveEntry });
    assert.equal(readFileSync(path.join(dir, "src", "index.ts"), "utf8"), "export const ok = true;\n");
    assert.equal(existsSync(path.join(dir, "evil-sym")), false);
    assert.equal(existsSync(path.join(dir, "evil-hard")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
