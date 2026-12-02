import { connection } from "next/server";
import { notFound } from "next/navigation";
import type { ComponentProps } from "react";
import { AnalysisHeader } from "@/components/analysis-header";
import { AnalysisView } from "@/components/analysis-view";
import { AnalysisProgress } from "@/components/progress/analysis-progress";
import { RerunProgress } from "@/components/progress/rerun-progress";
import { loadStoredAnalysis } from "@/lib/analysis/load";
import { AnalysisLoadError } from "@/lib/analysis/serving";
import { SCHEMA_VERSION } from "@/lib/parser/types";
import { isStale } from "@/lib/pipeline/stages";
import { rerunLeaseStatus, type RerunSnapshot } from "@/lib/pipeline/rerun-progress";
import { createServerSupabase } from "@/lib/supabase/server";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { ago } from "@/lib/time";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One address per analysis: the map once it's complete, the run's progress
// until then. The progress view refreshes this page when the last stage
// lands, so a finished run turns into its map in place.
export default async function AnalysisPage({ params }: PageProps<"/analyses/[id]">) {
  const { id } = await params;
  const loaded = UUID.test(id) ? await loadAnalysis(id) : null;
  if (!loaded) notFound();

  if (loaded.kind === "map") {
    const { result, modelRoles, header, publicationId } = loaded;
    // Only what the pane shows crosses to the browser, not the whole coverage report.
    return (
      <div className="flex h-full flex-col">
        <RerunProgress key={header.analysisId} analysisId={header.analysisId} snapshot={loaded.rerun}>
          <AnalysisHeader {...header} />
          <AnalysisView
            key={publicationId ?? "legacy"}
            files={result.files}
            edges={result.edges}
            routes={result.routes}
            symbols={result.symbols}
            routeCoverage={result.coverage.routes}
            modelRoles={modelRoles}
            analysisId={header.analysisId}
            commitSha={header.commitSha}
            publicationId={publicationId}
            repository={{
              name: header.repository.name,
              projects: result.projects,
              skipped: result.coverage.files.skipped,
              unresolved: result.coverage.imports.total.unresolved,
            }}
          />
        </RerunProgress>
      </div>
    );
  }

  if (loaded.kind === "outdated") {
    // Stored by an older parser. Showing it would present what that parser
    // never looked for (roles, routes, require() edges, export names) as
    // checked and found empty.
    return (
      <div className="flex h-full flex-col">
        <RerunProgress key={loaded.header.analysisId} analysisId={loaded.header.analysisId} snapshot={loaded.rerun}>
          <AnalysisHeader {...loaded.header} />
          <div className="px-3 py-3 text-xs">
            <p>This analysis was stored by an older version of the parser, which didn&apos;t read everything the current one does.</p>
            <p className="mt-0.5 text-fg-muted">Re-run it to map it with the current one.</p>
          </div>
        </RerunProgress>
      </div>
    );
  }

  const { props } = loaded;
  // A fresh mount per server render, so "unchanged since render" restarts with it.
  return <AnalysisProgress key={`${props.initial.status}:${props.initial.stage}:${props.started?.iso}`} {...props} />;
}

type Loaded =
  | ({ kind: "map"; publicationId: string | null; header: ComponentProps<typeof AnalysisHeader>; rerun: RerunSnapshot } & Awaited<ReturnType<typeof loadStoredAnalysis>>)
  | { kind: "outdated"; header: ComponentProps<typeof AnalysisHeader>; rerun: RerunSnapshot }
  | { kind: "progress"; props: ComponentProps<typeof AnalysisProgress> };

async function loadAnalysis(id: string, retryTurnover = true): Promise<Loaded | null> {
  // No organization filter: another organization's analysis isn't hidden
  // here, it doesn't come back from the query.
  const supabase = await createServerSupabase({ freshReads: true, renewForLongRequest: true });
  const observedAt = Date.now();
  const { data: analysis, error } = await supabase
    .from("analyses")
    .select("id, organization_id, status, stage, stage_message, error, commit_sha, schema_version, coverage, detected_projects, created_at, started_at, active_publication_id, project:projects(repo_owner, repo_name)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error("Couldn't load analysis.");
  if (!analysis?.project) return null;
  const repository = { owner: analysis.project.repo_owner, name: analysis.project.repo_name };

  if (analysis.status === "complete" && analysis.commit_sha) {
    const header = { analysisId: analysis.id, repository, commitSha: analysis.commit_sha };
    try {
      // The lease fields are internal. Read the timestamp only after the
      // caller's RLS read, scoped to the same organization and serving pointer.
      const lease = createAdminSupabase().from("analyses").select("managed_run_claimed_at")
        .eq("id", analysis.id).eq("organization_id", analysis.organization_id).eq("status", "complete")
        .abortSignal(new AbortController().signal);
      const { data, error } = await (analysis.active_publication_id === null
        ? lease.is("active_publication_id", null)
        : lease.eq("active_publication_id", analysis.active_publication_id)).maybeSingle();
      if (error) throw new AnalysisLoadError("rpc-failure");
      if (!data) throw new AnalysisLoadError("publication-turnover");
      const rerun = {
        publicationId: analysis.active_publication_id,
        lease: rerunLeaseStatus(data.managed_run_claimed_at, observedAt),
        observedAt,
      };
      if (analysis.schema_version !== SCHEMA_VERSION) return { kind: "outdated", header, rerun };
      const stored = await loadStoredAnalysis(supabase, {
        id: analysis.id,
        expectedPublicationId: analysis.active_publication_id,
        label: `${repository.owner}/${repository.name}`,
        coverage: analysis.coverage,
        projects: analysis.detected_projects,
      }, { reuseValidatedPublication: true });
      return { kind: "map", ...stored, header, rerun, publicationId: analysis.active_publication_id };
    } catch (error) {
      if (retryTurnover && error instanceof AnalysisLoadError && error.code === "publication-turnover") {
        return loadAnalysis(id, false);
      }
      throw error;
    }
  }

  // Stale is a fact about the moment of the request, worked out once here.
  await connection();
  const now = Date.now();
  return {
    kind: "progress",
    props: {
      analysisId: analysis.id,
      repository,
      commitSha: analysis.commit_sha,
      initial: {
        status: analysis.status,
        stage: analysis.stage,
        message: analysis.status === "failed" ? analysis.error : analysis.stage_message,
      },
      staleAtRender: isStale(analysis, now),
      started: analysis.started_at ? { iso: analysis.started_at, ago: ago(analysis.started_at, now) } : null,
    },
  };
}
