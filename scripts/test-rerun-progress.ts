import assert from "node:assert/strict";
import { test } from "node:test";
import { rerunLeaseStatus, rerunProgress, type RerunSnapshot } from "../lib/pipeline/rerun-progress.ts";
import { STALE_AFTER_MS } from "../lib/pipeline/stages.ts";

const acceptedAt = Date.parse("2026-11-22T10:00:00Z");
const prior = "previous-publication";
const request = { acceptedAt, publicationId: prior };
const claimedAt = new Date(acceptedAt).toISOString();
const snapshot: RerunSnapshot = { observedAt: acceptedAt + 5_000, publicationId: prior, lease: "idle" };

test("pre-claim dashboard response cannot end a newly submitted replacement", () => {
  assert.equal(rerunProgress({ ...snapshot, observedAt: acceptedAt }, request), "running");
});

test("a live lease keeps the published dashboard locked for this tab and other tabs", () => {
  const leased = { ...snapshot, lease: rerunLeaseStatus(claimedAt, snapshot.observedAt) };
  assert.equal(rerunProgress(leased, request), "running");
  assert.equal(rerunProgress(leased, null), "running");
  assert.equal(rerunProgress({ ...leased, publicationId: "new-publication" }, request), "running");
});

test("a new serving pointer completes a fast replacement even without an observed lease", () => {
  assert.equal(rerunProgress({ ...snapshot, publicationId: "new-publication" }, request), "published");
  assert.equal(rerunProgress(snapshot, { ...request, publicationId: null }), "published");
});

test("a released lease with the same publication reports failure rather than success", () => {
  assert.equal(rerunProgress(snapshot, request), "failed");
  assert.equal(rerunProgress(snapshot, null), "idle");
});

test("an expired lease unlocks retry using the existing stale-run threshold", () => {
  const observedAt = acceptedAt + STALE_AFTER_MS;
  const expired = { ...snapshot, lease: rerunLeaseStatus(claimedAt, observedAt), observedAt };
  assert.equal(rerunProgress(expired, request), "stalled");
  assert.equal(rerunProgress(expired, null), "stalled");
});
