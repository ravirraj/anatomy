import { STALE_AFTER_MS } from "./stages.ts";

export type RerunSnapshot = {
  publicationId: string | null;
  lease: ReturnType<typeof rerunLeaseStatus>;
  observedAt: number;
};

export type RerunRequest = Pick<RerunSnapshot, "publicationId"> & { acceptedAt: number };

export function rerunLeaseStatus(claimedAt: string | null, observedAt: number): "idle" | "running" | "stalled" {
  if (claimedAt === null) return "idle";
  return observedAt - Date.parse(claimedAt) < STALE_AFTER_MS ? "running" : "stalled";
}

export function rerunProgress(snapshot: RerunSnapshot, request: RerunRequest | null) {
  if (!request) return snapshot.lease;
  if (snapshot.lease === "running") return "running";
  if (snapshot.publicationId !== request.publicationId) return "published";
  if (snapshot.observedAt <= request.acceptedAt) return "running";
  return snapshot.lease === "stalled" ? "stalled" : "failed";
}

export function rerunState(snapshot: RerunSnapshot, request: RerunRequest | null, awaitingAcknowledgement: boolean) {
  const progress = rerunProgress(snapshot, request);
  // Publication turnover is authoritative even when the action transport is
  // still pending. Keep the existing refresh flight active from the click.
  const pending = awaitingAcknowledgement && (!request || request.publicationId === snapshot.publicationId);
  return { progress, active: pending || progress === "running" };
}
