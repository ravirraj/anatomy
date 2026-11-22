"use client";

import { useState, useTransition } from "react";
import { rerunAnalysis } from "@/app/(workspace)/actions";
import { useDashboardRerun } from "./rerun-progress";

export function RerunButton({ analysisId, onStarted, label = "Re-run" }: { analysisId: string; onStarted?: () => void; label?: string }) {
  const dashboard = useDashboardRerun();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      {error && <span role="alert" className="text-xs text-fg-muted">{error}</span>}
      <button
        type="button"
        disabled={pending || dashboard?.active}
        onClick={() => {
          if (dashboard) {
            void dashboard.start();
            return;
          }
          startTransition(async () => {
            try {
              const result = await rerunAnalysis(analysisId);
              setError(result.error);
              if (!result.error) onStarted?.();
            } catch {
              setError("Couldn’t start the re-run. Try again.");
            }
          });
        }}
        className="h-6 rounded border border-line px-2 text-xs hover:bg-raised disabled:text-fg-muted"
      >
        {pending ? "Starting…" : dashboard?.active ? "Re-running…" : label}
      </button>
    </span>
  );
}
