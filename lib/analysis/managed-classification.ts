import { isModelRole, type ModelRole } from "../roles.ts";
import { AnalysisLoadError } from "./serving.ts";

/** The action supplies its already-pinned lookup and dedicated writer. */
export async function classifyManagedExplanation(deps: {
  classify: () => Promise<{ role: ModelRole | null }>;
  persist: (role: ModelRole) => Promise<ModelRole>;
  recheck: () => Promise<void>;
}): Promise<{ labelled: { role: ModelRole | null } | null; labelError: string | null }> {
  try {
    const { role } = await deps.classify();
    await deps.recheck();
    if (role === null) return { labelled: { role: null }, labelError: null };
    if (typeof role !== "string" || !isModelRole(role)) throw new Error("Invalid model role");
    const winner = await deps.persist(role);
    if (typeof winner !== "string" || !isModelRole(winner)) throw new Error("Invalid persisted role");
    return { labelled: { role: winner }, labelError: null };
  } catch (error) {
    if (error instanceof AnalysisLoadError) throw error;
    // The writer deliberately sanitizes SQL failures. Check the caller's
    // pin to distinguish a cutover from an ordinary classification failure.
    await deps.recheck();
    return { labelled: null, labelError: "The file classification could not be saved." };
  }
}
