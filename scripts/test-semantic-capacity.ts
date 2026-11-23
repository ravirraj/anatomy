import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseRepository, parseRepositoryEnvelope, parseSelection, selectFiles } from "../lib/parser/index.ts";
import { validateSemanticFacts } from "../lib/semantic/contract.ts";
import { SemanticSizeError } from "../lib/semantic/safety.ts";

test("oversized JS/TS semantics are selected deterministically without changing ParseResult v7", () => {
  const root = mkdtempSync(join(tmpdir(), "anatomy-capacity-fixture-"));
  try {
    for (let file = 0; file < 8; file++) {
      const imports = file < 7 ? `import "./fixture-${file + 1}";\n` : "";
      const declarations = Array.from({ length: 1800 }, (_, index) => `export const value${index} = ${index};\n`).join("");
      writeFileSync(join(root, `fixture-${file}.ts`), imports + declarations);
    }
    const request = { repositoryKey: "capacity-fixture", revision: "fixed" };
    assert.throws(() => parseSelection(selectFiles(root), request), SemanticSizeError);
    const envelope = parseRepositoryEnvelope(root, request);
    assert.equal(JSON.stringify(envelope.base), JSON.stringify(parseRepository(root)));
    assert.equal(envelope.base.files.length, 8);
    assert.equal(envelope.semantics.status, "present");
    const { facts } = envelope.semantics;
    const [assessment] = facts.assessments;
    const excluded = assessment.files.filter((file) => file.selection === "excluded-policy");
    assert(excluded.length > 0 && excluded.length < 8);
    assert(excluded.every((file) => file.syntax === "not-requested" && file.reason?.includes("size budget")));
    assert(facts.declarations.length > 0 && facts.declarations.length < 14_400);
    const containers = new Set(facts.containers.map((container) => container.id));
    for (const relation of facts.relations) {
      if (relation.kind === "imports") assert(containers.has(relation.from) && containers.has(relation.to));
    }
    assert.deepEqual(parseRepositoryEnvelope(root, request).semantics, envelope.semantics);
    validateSemanticFacts(facts, {
      sources: new Map(facts.sources.map((source) => [source.id, readFileSync(join(root, source.path))])),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
