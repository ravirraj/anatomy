import { digest, type SourceChunk } from './chunks.ts';

export const UNIT_POLICY = 'adjacent-compatible-exact-1';
export type EmbeddingUnit = {
  id: string; inputId: string; policy: string; text: string; tokens: number;
  occurrences: readonly SourceChunk[];
  context: { basis: 'source-only'; synthetic: false };
};
type Options = { tokenCount: (text: string) => number; maxTokens?: number; group?: boolean };
const inputIdentity = (policy: string, occurrences: readonly SourceChunk[], text: string) =>
  digest([policy, [...new Set(occurrences.map(c => c.provenance.policy))].sort(), text]);

/** Offline preparation only. Chunks must come from an authorized, hash-verified
 * source snapshot. Input text is always a contiguous exact source slice; these
 * units do not grant permission to serve evidence or manufacture source spans. */
export function prepareEmbeddingUnits(chunks: readonly SourceChunk[], options: Options): EmbeddingUnit[] {
  const max = options.maxTokens ?? 512;
  if (!Number.isSafeInteger(max) || max < 2 || max > 1024) throw Error('Invalid token limit');
  const count = (text: string) => {
    const n = options.tokenCount(text);
    if (!Number.isSafeInteger(n) || n < 2) throw Error('Invalid model token count');
    return n;
  };
  const policy = `${UNIT_POLICY}/${options.group === false ? 'single' : 'group'}/${max}`;
  const result: EmbeddingUnit[] = [];
  let pending: SourceChunk[] = [], text = '', tokens = 0;
  const flush = () => {
    if (text.trim()) {
      const inputId = inputIdentity(policy, pending, text);
      result.push({id: digest([policy, pending.map(c => c.id)]), inputId, policy, text, tokens,
        occurrences: structuredClone(pending), context: {basis: 'source-only', synthetic: false}});
    }
    pending = []; text = ''; tokens = 0;
  };
  for (const c of chunks) {
    if (!c.text.isWellFormed() || Buffer.byteLength(c.text) !== c.extent.endByte - c.extent.startByte) throw Error('Invalid source occurrence');
    if (count(c.text) > 1024 || Buffer.byteLength(c.text) > 32768) throw Error('Oversized model input');
    const previous = pending.at(-1);
    const compatible = previous && options.group !== false &&
      previous.fileId === c.fileId && previous.path === c.path && previous.contentHash === c.contentHash &&
      digest(previous.scope) === digest(c.scope) && previous.extent.source === c.extent.source &&
      previous.extent.endByte === c.extent.startByte &&
      previous.declaration?.id === c.declaration?.id && digest(previous.provenance) === digest(c.provenance);
    const combined = compatible ? text + c.text : c.text;
    const n = count(combined);
    if (!compatible || n > max || Buffer.byteLength(combined) > 32768) flush();
    // Existing chunks over the grouping target stay whole (up to the verified
    // model cap). Splitting them would invent another coordinate contract.
    pending.push(c); text += c.text; tokens = count(text);
    if (tokens >= max || options.group === false) flush();
  }
  flush(); return result;
}

export type ReusableVector = { organizationId: string; spaceId: string; inputId: string; policy: string; vector: readonly number[] };
/** Pure offline reuse planning, with supplied vectors only. No cache/storage.
 * New occurrences are retained even when exact compatible inputs are reused. */
export function planEmbeddingReuse(units: readonly EmbeddingUnit[], previous: readonly ReusableVector[], organizationId: string, spaceId: string, dimensions: number) {
  if (!organizationId || !spaceId || !Number.isSafeInteger(dimensions) || dimensions < 1 || dimensions > 8192) throw Error('Invalid reuse scope');
  const available = new Map<string, readonly number[]>();
  for (const p of previous) {
    if (p.organizationId !== organizationId || p.spaceId !== spaceId) continue;
    if (p.vector.length !== dimensions || !Array.from(p.vector).every(Number.isFinite) || !Array.from(p.vector).some(x => x !== 0)) continue;
    const key = digest([p.policy,p.inputId]);
    const old = available.get(key);
    if (old && digest(old) !== digest(p.vector)) throw Error('Conflicting supplied vectors');
    available.set(key, [...p.vector]);
  }
  return units.map(unit => {
    if (unit.occurrences.some(c => c.scope.organizationId !== organizationId)) throw Error('Reuse tenant mismatch');
    if (unit.text !== unit.occurrences.map(c => c.text).join('') || unit.inputId !== inputIdentity(unit.policy, unit.occurrences, unit.text)) throw Error('Embedding input identity mismatch');
    const vector = available.get(digest([unit.policy, unit.inputId]));
    return {unit, vector: vector ? [...vector] : null};
  });
}
