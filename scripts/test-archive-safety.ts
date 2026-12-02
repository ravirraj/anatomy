import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { Header, x as extract } from "tar";
import { downloadArchive, isSafeArchiveEntry, PipelineError } from "../lib/pipeline/github.ts";

function tarEntry(
  headerFields: { path: string; type: "File" | "Directory" | "SymbolicLink" | "Link"; size?: number; linkpath?: string },
  body?: Buffer,
): Buffer {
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
  assert.equal(isSafeArchiveEntry("repo/../escape.ts", { type: "File" }), false);
  assert.equal(isSafeArchiveEntry("repo/bad\0name.ts", { type: "File" }), false);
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

test("downloadArchive blocks path traversal, absolute paths, and malformed NUL paths", async () => {
  const payload = Buffer.from("safe");
  const evil = Buffer.from("evil");
  const tarBuffer = Buffer.concat([
    tarEntry({ path: "owner-repo-sha/safe.ts", type: "File", size: payload.length }, payload),
    tarEntry({ path: "owner-repo-sha/../../outside-traversal.txt", type: "File", size: evil.length }, evil),
    tarEntry({ path: "../outside-direct.txt", type: "File", size: evil.length }, evil),
    tarEntry({ path: "/etc/outside-abs.txt", type: "File", size: evil.length }, evil),
    tarEntry({ path: "owner-repo-sha/bad\0name.ts", type: "File", size: evil.length }, evil),
    Buffer.alloc(1024),
  ]);
  const gzipped = gzipSync(tarBuffer);
  const parent = mkdtempSync(path.join(tmpdir(), "anatomy-archive-parent-"));
  const dir = path.join(parent, "repo");
  mkdirSync(dir);
  try {
    const bytes = await downloadArchive(
      { owner: "owner", name: "repo" },
      "0".repeat(40),
      dir,
      { fetchImpl: async () => new Response(gzipped, { status: 200 }) },
    );
    assert.equal(bytes, gzipped.byteLength);
    assert.equal(readFileSync(path.join(dir, "safe.ts"), "utf8"), "safe");
    assert.equal(existsSync(path.join(parent, "outside-traversal.txt")), false);
    assert.equal(existsSync(path.join(parent, "outside-direct.txt")), false);
    assert.equal(existsSync(path.resolve("/etc/outside-abs.txt")), false);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("downloadArchive rejects oversized declared content-length and oversized streams", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "anatomy-archive-limit-"));
  try {
    await assert.rejects(
      () => downloadArchive(
        { owner: "owner", name: "repo" },
        "0".repeat(40),
        dir,
        {
          maxArchiveBytes: 64,
          fetchImpl: async () => new Response(Buffer.alloc(10), { status: 200, headers: { "content-length": "128" } }),
        },
      ),
      (err: unknown) => err instanceof PipelineError && /archive is over/.test(err.message) && !/100 MB/.test(err.message),
    );

    const payload = Buffer.alloc(256, 65);
    const gzipped = gzipSync(Buffer.concat([
      tarEntry({ path: "owner-repo-sha/big.txt", type: "File", size: payload.length }, payload),
      Buffer.alloc(1024),
    ]));
    await assert.rejects(
      () => downloadArchive(
        { owner: "owner", name: "repo" },
        "0".repeat(40),
        dir,
        {
          maxArchiveBytes: Math.max(16, gzipped.byteLength - 1),
          fetchImpl: async () => new Response(new ReadableStream({
            start(controller) {
              controller.enqueue(gzipped);
              controller.close();
            },
          }), { status: 200 }),
        },
      ),
      (err: unknown) => err instanceof PipelineError && /archive is over/.test(err.message) && !/100 MB/.test(err.message),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
