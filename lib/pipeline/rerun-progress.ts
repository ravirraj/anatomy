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
  if (snapshot.lease === "running" || snapshot.observedAt <= request.acceptedAt) return "running";
  if (snapshot.publicationId !== request.publicationId) return "published";
  return snapshot.lease === "stalled" ? "stalled" : "failed";
}
