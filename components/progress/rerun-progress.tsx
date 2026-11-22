"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { rerunAnalysis } from "@/app/(workspace)/actions";
import { rerunProgress, type RerunRequest, type RerunSnapshot } from "@/lib/pipeline/rerun-progress";
import { useProgressRefresh } from "./use-progress";

const RerunContext = createContext<{ active: boolean; start: () => Promise<void> } | null>(null);

export function useDashboardRerun() {
  return useContext(RerunContext);
}

export function RerunProgress({ analysisId, snapshot, children }: {
  analysisId: string;
  snapshot: RerunSnapshot;
  children: ReactNode;
}) {
  const submitting = useRef(false);
  const [starting, setStarting] = useState(false);
  const [request, setRequest] = useState<RerunRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const progress = rerunProgress(snapshot, request);
  const active = starting || progress === "running";
  useProgressRefresh(progress === "running");

  const start = useCallback(async () => {
    if (submitting.current || active) return;
    submitting.current = true;
    setStarting(true);
    setError(null);
    setRequest(null);
    try {
      const result = await rerunAnalysis(analysisId);
      if (result.error !== null) setError(result.error);
      else setRequest({ publicationId: snapshot.publicationId, acceptedAt: result.acceptedAt });
    } catch {
      setError("Couldn’t start the re-run. Try again.");
    } finally {
      submitting.current = false;
      setStarting(false);
    }
  }, [active, analysisId, snapshot.publicationId]);

  const failure = error ?? (progress === "failed"
    ? "Re-run ended without publishing a new result. The previous dashboard is still available."
    : progress === "stalled" ? "Re-run stopped reporting progress. Try again." : null);

  return (
    <RerunContext.Provider value={{ active, start }}>
      {active && (
        <p role="status" className="border-b border-line px-3 py-2 text-xs">
          {starting ? "Starting re-run…" : "Re-running analysis. Showing the previous dashboard until the new result is ready."}
        </p>
      )}
      {!active && failure && <p role="alert" className="border-b border-line px-3 py-2 text-xs">{failure}</p>}
      {!active && !failure && progress === "published" && (
        <p role="status" className="border-b border-line px-3 py-2 text-xs">Re-run complete. Showing the new publication.</p>
      )}
      {children}
    </RerunContext.Provider>
  );
}
