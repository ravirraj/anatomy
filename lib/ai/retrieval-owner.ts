import { createSourceIndex } from '../semantic/coordinates.ts';
import type { Declaration, SemanticFactsV1, Span } from '../semantic/types.ts';

/** A verified source prefix, not a claim that a large declaration is complete. */
export type ExecutableOwner = {
  matchId: string;
  ownerId: string;
  name: string | null;
  extent: Span;
  startLine: number;
  endLine: number;
  complete: boolean;
};
const executable = (d: Declaration) => ['function', 'method', 'constructor'].includes(d.kind)
  || (['constant', 'variable', 'property', 'field'].includes(d.kind) && d.signatures.length > 0);
const contains = (outer: Span, inner: Span) => outer.source === inner.source && outer.startByte <= inner.startByte && outer.endByte >= inner.endByte;
const lastLine = (span: Span) => span.end.line - Number(span.end.column === 0 && span.end.line > span.start.line);

/** Resolve only explicit indexed ownership corroborated by physical containment.
 * Never infer executable ownership from names, indentation or repository paths.
 * A bounded prefix ends on a complete indexed child where one is available.
 */
export function resolveExecutableOwner(facts: SemanticFactsV1, parameter: Declaration, match: Span, raw: string): ExecutableOwner | undefined {
  try {
    if (parameter.kind !== 'parameter' || parameter.origin.kind !== 'repository') return;
    if (!parameter.origin.sites.some(s => s.extent.source === match.source && s.extent.startByte === match.startByte && s.extent.endByte === match.endByte)) return;
    const source = facts.sources.find(s => s.id === match.source);
    if (!source) return;
    const index = createSourceIndex(source, Buffer.from(raw));
    index.validate(match);
    const byId = new Map(facts.declarations.map(d => [d.id, d]));
    const parent = parameter.owner && byId.get(parameter.owner);
    // An unknown intermediary (e.g. an untyped arrow-valued constant) is not
    // permission to jump outward to a larger function.
    if (!parent || !executable(parent) || parent.id === parameter.id || parent.context !== parameter.context) return;
    const owners: { declaration: Declaration; extent: Span }[] = [];
    for (const d of facts.declarations) {
      if (!executable(d) || d.context !== parameter.context || d.origin.kind !== 'repository') continue;
      for (const site of d.origin.sites) {
        if (site.role !== 'definition' || !contains(site.extent, match)) continue;
        index.validate(site.extent);
        owners.push({ declaration: d, extent: site.extent });
      }
    }
    owners.sort((a, b) => (a.extent.endByte - a.extent.startByte) - (b.extent.endByte - b.extent.startByte));
    const owner = owners[0];
    if (!owner || owner.declaration.id !== parent.id || owners.some(o => o !== owner && o.extent.endByte - o.extent.startByte === owner.extent.endByte - owner.extent.startByte)) return;
    if (owners.some(o => !contains(o.extent, owner.extent))) return;
    const lines = raw.split('\n');
    const startLine = owner.extent.start.line, ownerEnd = lastLine(owner.extent);
    let endLine = startLine - 1, characters = 0;
    // Fixed bounded implementation context; never grow every parameter to an
    // arbitrarily large enclosing function. These are policy caps, not locations.
    while (endLine < ownerEnd && endLine - startLine + 1 < 80) {
      const cost = (lines[endLine]?.length ?? 0) + 1;
      if (characters + cost > 2400) break;
      characters += cost; endLine++;
    }
    if (endLine < ownerEnd) {
      const boundaries: number[] = [];
      for (const child of facts.declarations) {
        if (child.owner !== parent.id || child.kind === 'parameter' || child.origin.kind !== 'repository') continue;
        for (const site of child.origin.sites) {
          if (!contains(owner.extent, site.extent)) continue;
          index.validate(site.extent);
          const end = lastLine(site.extent);
          if (end > match.end.line && end <= endLine) boundaries.push(end);
        }
      }
      if (boundaries.length) endLine = Math.max(...boundaries);
    }
    if (endLine <= match.end.line) return;
    return { matchId: parameter.id, ownerId: parent.id, name: parent.name, extent: owner.extent, startLine, endLine, complete: endLine === ownerEnd };
  } catch { return; } // Bad hash/coordinates or ambiguous facts retain old behavior.
}

/**
 * Resolve the complete executable owner when affordable (<= 160 lines and <= 4800 chars),
 * or the highest-scoring question-relevant subregion for larger declarations.
 * Preserves fail-closed physical byte/line/hash and containment verification.
 */
export function resolveQuestionOwnerRegion(
  facts: SemanticFactsV1,
  declaration: Declaration,
  match: Span,
  raw: string,
  queryTokens: readonly string[] = [],
): ExecutableOwner | undefined {
  try {
    if (declaration.origin.kind !== 'repository') return;
    if (!declaration.origin.sites.some(s => s.extent.source === match.source && s.extent.startByte === match.startByte && s.extent.endByte === match.endByte)) return;
    const source = facts.sources.find(s => s.id === match.source);
    if (!source) return;
    const index = createSourceIndex(source, Buffer.from(raw));
    index.validate(match);
    const byId = new Map(facts.declarations.map(d => [d.id, d]));

    let targetDecl: Declaration | undefined;
    if (executable(declaration)) {
      targetDecl = declaration;
    } else if (declaration.owner) {
      const parent = byId.get(declaration.owner);
      if (!parent || !executable(parent) || parent.id === declaration.id || parent.context !== declaration.context) return;
      targetDecl = parent;
    }
    if (!targetDecl) return;

    const owners: { declaration: Declaration; extent: Span }[] = [];
    for (const d of facts.declarations) {
      if (!executable(d) || d.context !== declaration.context || d.origin.kind !== 'repository') continue;
      for (const site of d.origin.sites) {
        if (site.role !== 'definition' || !contains(site.extent, match)) continue;
        index.validate(site.extent);
        owners.push({ declaration: d, extent: site.extent });
      }
    }
    owners.sort((a, b) => (a.extent.endByte - a.extent.startByte) - (b.extent.endByte - b.extent.startByte));
    const owner = owners[0];
    if (!owner || owner.declaration.id !== targetDecl.id || owners.some(o => o !== owner && o.extent.endByte - o.extent.startByte === owner.extent.endByte - owner.extent.startByte)) return;
    if (owners.some(o => !contains(o.extent, owner.extent))) return;

    const lines = raw.split('\n');
    const declStart = owner.extent.start.line;
    const declEnd = lastLine(owner.extent);
    let totalChars = 0;
    for (let ln = declStart - 1; ln < declEnd; ln++) totalChars += (lines[ln]?.length ?? 0) + 1;

    // Complete executable block when affordable.
    if (declEnd - declStart + 1 <= 160 && totalChars <= 4800) {
      return {
        matchId: declaration.id,
        ownerId: targetDecl.id,
        name: targetDecl.name,
        extent: owner.extent,
        startLine: declStart,
        endLine: declEnd,
        complete: true,
      };
    }

    // Large declaration: score 60-line / 2400-char subregions against query tokens + match line.
    const cleanTokens = queryTokens.map(t => t.toLowerCase()).filter(t => t.length >= 3);
    let bestStart = declStart;
    let bestScore = -1;
    const step = 15;
    for (let candStart = declStart; candStart <= declEnd; candStart += step) {
      let candEnd = candStart - 1;
      let chars = 0;
      while (candEnd < declEnd && candEnd - candStart + 1 < 65) {
        const cost = (lines[candEnd]?.length ?? 0) + 1;
        if (chars + cost > 2400) break;
        chars += cost;
        candEnd++;
      }
      const sliceLower = lines.slice(candStart - 1, candEnd).join('\n').toLowerCase();
      let score = 0;
      for (const tok of cleanTokens) {
        if (sliceLower.includes(tok)) score += 10;
      }
      if (candStart <= match.start.line && candEnd >= match.end.line) score += 6;
      if (score > bestScore) {
        bestScore = score;
        bestStart = candStart;
      }
      if (candEnd >= declEnd) break;
    }

    let endLine = bestStart - 1;
    let characters = 0;
    while (endLine < declEnd && endLine - bestStart + 1 < 80) {
      const cost = (lines[endLine]?.length ?? 0) + 1;
      if (characters + cost > 2400) break;
      characters += cost;
      endLine++;
    }
    if (endLine < bestStart) return;
    return {
      matchId: declaration.id,
      ownerId: targetDecl.id,
      name: targetDecl.name,
      extent: owner.extent,
      startLine: bestStart,
      endLine,
      complete: bestStart === declStart && endLine === declEnd,
    };
  } catch { return; }
}
