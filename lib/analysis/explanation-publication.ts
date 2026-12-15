import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../supabase/database.types.ts";
import {
  AnalysisLoadError, resolveAnalysisPointer, tryBuildServingSnapshot,
  type AnalysisPointer, type ServingSnapshot,
} from "./serving.ts";

type Db = SupabaseClient<Database>;

export type LegacyPublicationScope = {
  kind: "legacy-unmanaged";
  organizationId: string;
  analysisId: string;
  publicationId: null;
};

export type ManagedPublicationScope = {
  kind: "managed";
  organizationId: string;
  analysisId: string;
  publicationId: string;
  attempt: number;
  freezeToken: string;
};

export type PublicationScope = LegacyPublicationScope | ManagedPublicationScope;

export type ExplanationPublication = {
  organizationId: string;
  analysisId: string;
} & ({ publicationId: null } | { publicationId: string; attempt: number; freezeToken: string });

export function toPublicationScope(pin: ExplanationPublication): PublicationScope {
  if (pin.publicationId === null) {
    return { kind: "legacy-unmanaged", organizationId: pin.organizationId, analysisId: pin.analysisId, publicationId: null };
  }
  return {
    kind: "managed",
    organizationId: pin.organizationId,
    analysisId: pin.analysisId,
    publicationId: pin.publicationId,
    attempt: pin.attempt,
    freezeToken: pin.freezeToken,
  };
}

export async function pinExplanationScope(
  db: Db,
  id: string,
  organizationId: string,
  options?: { pointer?: AnalysisPointer },
): Promise<{ publication: PublicationScope; initialSnapshot?: ServingSnapshot }> {
  const pointer = options?.pointer ?? await resolveAnalysisPointer(db, id);
  if (pointer.organizationId !== organizationId) throw new AnalysisLoadError("publication-turnover");
  if (pointer.kind === "legacy-unmanaged") return { publication: pointer };
  const { data, error } = await db.rpc("read_serving_publication", { p_org: organizationId, p_analysis: id });
  if (error?.code === "SR001") throw new AnalysisLoadError("publication-turnover");
  if (error) throw new AnalysisLoadError("rpc-failure");
  if (typeof data !== "object" || data === null || Array.isArray(data)
    || data.organizationId !== organizationId || data.analysisId !== id
    || data.publicationId !== pointer.publicationId || typeof data.attempt !== "number"
    || !Number.isSafeInteger(data.attempt) || data.attempt < 1 || typeof data.freezeToken !== "string"
    || !/^[0-9a-f]{64}$/.test(data.freezeToken)) throw new AnalysisLoadError("invalid-serving-pointer");
  const initialSnapshot = tryBuildServingSnapshot(pointer, data);
  return {
    publication: { ...pointer, attempt: data.attempt, freezeToken: data.freezeToken },
    ...(initialSnapshot ? { initialSnapshot } : {}),
  };
}

export async function pinExplanationPublication(
  db: Db,
  id: string,
  organizationId: string,
  options?: { pointer?: AnalysisPointer },
): Promise<ExplanationPublication> {
  const { publication } = await pinExplanationScope(db, id, organizationId, options);
  return publication;
}

export async function checkExplanationPublication(db: Db, pin: ExplanationPublication, file?: { id: string; hash: string }) {
  const pointer = await resolveAnalysisPointer(db, pin.analysisId).catch(error => {
    if (error instanceof AnalysisLoadError && ["analysis-not-found", "invalid-serving-pointer", "unauthorized"].includes(error.code)) {
      throw new AnalysisLoadError("publication-turnover");
    }
    throw error;
  });
  if (pointer.organizationId !== pin.organizationId || pointer.publicationId !== pin.publicationId) {
    throw new AnalysisLoadError("publication-turnover");
  }
  if (pin.publicationId === null) return;
  const { data, error } = await db.from("analysis_publications").select("attempt,manifest_digest,state")
    .eq("organization_id", pin.organizationId).eq("analysis_id", pin.analysisId)
    .eq("publication_id", pin.publicationId).maybeSingle();
  if (error) throw new AnalysisLoadError("rpc-failure");
  if (data?.state !== "sealed" || data.attempt !== pin.attempt || data.manifest_digest !== pin.freezeToken) {
    throw new AnalysisLoadError("publication-turnover");
  }
  if (!file) return;
  const checked = await db.from("files").select("hash,content_status").eq("organization_id", pin.organizationId)
    .eq("analysis_id", pin.analysisId).eq("publication_id", pin.publicationId).eq("id", file.id).maybeSingle();
  if (checked.error) throw new AnalysisLoadError("rpc-failure");
  if (checked.data?.hash !== file.hash || !["stored", "absent"].includes(checked.data.content_status)) {
    throw new AnalysisLoadError("publication-turnover");
  }
}
