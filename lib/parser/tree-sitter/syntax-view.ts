import type { Node } from "web-tree-sitter";

/** Borrowed read-only syntax. No Web Tree-sitter Parser, Tree, or Node escapes. */
export type SyntaxNode = {
  readonly type: string;
  readonly text: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly startPosition: { row: number; column: number };
  readonly endPosition: { row: number; column: number };
  readonly children: readonly SyntaxNode[];
  readonly namedChildren: readonly SyntaxNode[];
  childForFieldName(name: string): SyntaxNode | null;
};

export function borrowSyntax(node: Node, assertLive: () => void): SyntaxNode {
  const read = <T>(get: () => T): T => { assertLive(); return get(); };
  return {
    get type() { return read(() => node.type); },
    get text() { return read(() => node.text); },
    get startIndex() { return read(() => node.startIndex); },
    get endIndex() { return read(() => node.endIndex); },
    get startPosition() { return read(() => ({ ...node.startPosition })); },
    get endPosition() { return read(() => ({ ...node.endPosition })); },
    get children() { return read(() => node.children.map((child) => borrowSyntax(child, assertLive))); },
    get namedChildren() { return read(() => node.namedChildren.map((child) => borrowSyntax(child, assertLive))); },
    childForFieldName(name) {
      return read(() => {
        const child = node.childForFieldName(name);
        return child ? borrowSyntax(child, assertLive) : null;
      });
    },
  };
}
