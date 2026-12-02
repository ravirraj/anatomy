"use client";

import { RerunButton } from "./progress/rerun-button";

export function AnalysisHeader({ analysisId, repository, commitSha }: { analysisId: string; repository: { owner: string; name: string }; commitSha: string }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-3 border-b border-line px-3 text-xs">
      <h1 className="font-mono text-[13px]">
        <span className="text-fg-muted">{repository.owner}/</span>
        {repository.name}
      </h1>
      <span className="font-mono text-fg-muted" title={commitSha}>
        {commitSha.slice(0, 7)}
      </span>
      <span className="ml-auto">
        <RerunButton analysisId={analysisId} />
      </span>
    </div>
  );
}
