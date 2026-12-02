import type { Tree } from "web-tree-sitter";

export type SyntaxIssue = { line: number; detail: string };

// Infrastructure-only: the actual tree never crosses the stage boundary.
// Cursor traversal includes anonymous children, unlike namedChildren walkers.
export function strictSyntaxIssue(tree: Tree | null, expectedRoot: string): SyntaxIssue | null {
  if (!tree) return { line: 1, detail: "no syntax tree" };
  const root = tree.rootNode;
  if (root.type !== expectedRoot) {
    return { line: root.startPosition.row + 1, detail: `expected ${expectedRoot} root, got ${root.type}` };
  }
  const cursor = root.walk();
  try {
    for (;;) {
      const node = cursor.currentNode;
      if (node.type === "ERROR" || node.isMissing) {
        return { line: node.startPosition.row + 1, detail: node.isMissing ? `missing ${node.type}` : "syntax ERROR" };
      }
      if (cursor.gotoFirstChild()) continue;
      for (;;) {
        if (cursor.gotoNextSibling()) break;
        if (!cursor.gotoParent()) return root.hasError ? { line: 1, detail: "syntax recovery detected" } : null;
      }
    }
  } finally {
    cursor.delete();
  }
}
