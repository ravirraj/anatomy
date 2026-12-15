import { Node, SyntaxKind, ts, type ImportClause, type SourceFile } from "ts-morph";
import type { EdgeKind, ParsedSymbol, SymbolKind } from "./types.ts";

export type RawImport = {
  kind: EdgeKind;
  line: number;
  typeOnly: boolean;
  /**
   * The import's own syntax node — its statement, or the call expression for
   * `import()`/`require()` — so a consumer that needs the site's exact source
   * span (the semantic producer) can read it. Coverage never reads this; it
   * is purely an address of where the import sits.
   */
  site?: Node;
} & (
  | { literal: true; specifier: string }
  // import(someVariable), require(someVariable): seen and reported, but there is no path to resolve.
  | { literal: false; expression: string }
);

export function extractImports(sourceFile: SourceFile): RawImport[] {
  const found: RawImport[] = [];

  // Static imports and re-exports are only legal at the top level of a module.
  for (const statement of sourceFile.getStatements()) {
    if (Node.isImportDeclaration(statement)) {
      const clause = statement.getImportClause();
      found.push({
        kind: "import",
        literal: true,
        specifier: statement.getModuleSpecifierValue(),
        line: statement.getStartLineNumber(),
        typeOnly: clause ? isTypeOnlyClause(clause) : false,
        site: statement,
      });
    } else if (Node.isExportDeclaration(statement)) {
      const specifier = statement.getModuleSpecifierValue();
      if (specifier === undefined) continue; // `export { a }` names a local, not a file
      found.push({
        kind: "re-export",
        literal: true,
        specifier,
        line: statement.getStartLineNumber(),
        typeOnly: statement.isTypeOnly() || allTypeOnly(statement.getNamedExports()),
        site: statement,
      });
    } else if (Node.isImportEqualsDeclaration(statement)) {
      // `import x = require("y")` is TypeScript import syntax, not a require() call.
      const reference = statement.getModuleReference();
      if (Node.isExternalModuleReference(reference)) {
        const expression = reference.getExpression();
        if (expression && Node.isStringLiteral(expression)) {
          found.push({
            kind: "import",
            literal: true,
            specifier: expression.getLiteralValue(),
            line: statement.getStartLineNumber(),
            typeOnly: statement.isTypeOnly(),
            site: statement,
          });
        }
      }
    }
  }

  // import() and require() can appear anywhere an expression can. The
  // `require` inside `import x = require("y")` above is not a call expression,
  // so nothing here sees it a second time.
  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    const kind: EdgeKind | null =
      callee.getKind() === SyntaxKind.ImportKeyword
        ? "dynamic-import"
        : Node.isIdentifier(callee) && callee.getText() === "require"
          ? "require"
          : null;
    if (kind === null) continue;
    const [argument] = call.getArguments();
    const line = call.getStartLineNumber();
    if (argument && (Node.isStringLiteral(argument) || Node.isNoSubstitutionTemplateLiteral(argument))) {
      found.push({ kind, literal: true, specifier: argument.getLiteralValue(), line, typeOnly: false, site: call });
    } else {
      found.push({ kind, literal: false, expression: argument ? argument.getText() : "", line, typeOnly: false, site: call });
    }
  }

  return found;
}

/** What `module.exports = <value>` is called when the value's own names can't all be read. */
export const WHOLE_MODULE = "module.exports";

/**
 * The names a file exports, read from its own syntax: ESM export statements at
 * the top level, and CommonJS assignments to module.exports or exports
 * wherever they appear. Source order, each name once.
 */
export type RawImportBinding = {
  /** Local name the module is bound to in this file. */
  local: string;
  /** Name exported by the source module ("default" for default imports). */
  imported: string;
  /** Module specifier as written. */
  specifier: string;
  kind: "named" | "default" | "namespace";
  line: number;
};

/**
 * The names a file imports from other modules, as written. Resolution to a
 * target file happens in the parser (resolve.ts), so this stays pure syntax.
 */
export function extractImportBindings(sourceFile: SourceFile): RawImportBinding[] {
  const found: RawImportBinding[] = [];
  for (const statement of sourceFile.getStatements()) {
    if (!Node.isImportDeclaration(statement)) continue;
    const specifier = statement.getModuleSpecifierValue();
    const clause = statement.getImportClause();
    if (!clause) continue;
    const line = statement.getStartLineNumber();
    const defaultImport = clause.getDefaultImport();
    if (defaultImport) {
      found.push({ local: defaultImport.getText(), imported: "default", specifier, kind: "default", line });
    }
    const namespaceImport = clause.getNamespaceImport();
    if (namespaceImport) {
      found.push({ local: namespaceImport.getText(), imported: "*", specifier, kind: "namespace", line });
    }
    for (const named of clause.getNamedImports()) {
      const imported = named.getNameNode().getText();
      const local = named.getAliasNode()?.getText() ?? imported;
      found.push({ local, imported, specifier, kind: "named", line });
    }
  }
  return found;
}

export function extractExports(sourceFile: SourceFile): string[] {
  const found: { name: string; at: number }[] = [];
  const add = (name: string, at: Node) => found.push({ name, at: at.getStart() });

  for (const statement of sourceFile.getStatements()) {
    if (Node.isExportDeclaration(statement)) {
      // `export * from` names nothing here; `export * as ns from` names ns.
      const namespace = statement.getNamespaceExport();
      if (namespace) add(namespace.getName(), statement);
      for (const specifier of statement.getNamedExports()) {
        add(specifier.getAliasNode()?.getText() ?? specifier.getName(), specifier);
      }
    } else if (Node.isExportAssignment(statement)) {
      // `export = x` is TypeScript's spelling of module.exports = x.
      if (statement.isExportEquals()) addWholeModule(statement.getExpression(), add);
      else add("default", statement);
    } else if (Node.isVariableStatement(statement)) {
      if (!statement.hasExportKeyword()) continue;
      for (const declaration of statement.getDeclarations()) {
        const name = declaration.getNameNode();
        if (Node.isIdentifier(name)) add(name.getText(), name);
        // `export const { a, b: c } = x` exports a and c.
        else for (const element of name.getDescendantsOfKind(SyntaxKind.BindingElement)) {
          const bound = element.getNameNode();
          if (Node.isIdentifier(bound)) add(bound.getText(), bound);
        }
      }
    } else if (
      Node.isFunctionDeclaration(statement) ||
      Node.isClassDeclaration(statement) ||
      Node.isInterfaceDeclaration(statement) ||
      Node.isTypeAliasDeclaration(statement) ||
      Node.isEnumDeclaration(statement) ||
      Node.isModuleDeclaration(statement) ||
      Node.isImportEqualsDeclaration(statement)
    ) {
      if (!statement.hasExportKeyword()) continue;
      if (statement.hasDefaultKeyword()) {
        add("default", statement);
        continue;
      }
      const name = statement.getNameNode();
      // `declare module "x"` is named by a string and exports nothing from this file.
      if (name && Node.isIdentifier(name)) add(name.getText(), name);
    }
  }

  for (const assignment of sourceFile.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    if (assignment.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) continue;
    const target = assignment.getLeft();
    if (isModuleExports(target)) {
      addWholeModule(assignment.getRight(), add);
      continue;
    }
    // module.exports.name = …, exports.name = …, and the ["name"] forms.
    if (Node.isPropertyAccessExpression(target) || Node.isElementAccessExpression(target)) {
      const object = target.getExpression();
      if (!isModuleExports(object) && !(Node.isIdentifier(object) && object.getText() === "exports")) continue;
      const name = Node.isPropertyAccessExpression(target) ? target.getName() : literalText(target.getArgumentExpression());
      if (name !== null) add(name, target);
    }
  }

  // Object.defineProperty(exports, "name", …) is how compiled CommonJS writes
  // them. "__esModule" is the compiler's own marker, not something exported.
  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (call.getExpression().getText() !== "Object.defineProperty") continue;
    const [object, key] = call.getArguments();
    if (!object || !(isModuleExports(object) || object.getText() === "exports")) continue;
    const name = literalText(key);
    if (name !== null && name !== "__esModule") add(name, call);
  }

  found.sort((a, b) => a.at - b.at);
  return [...new Set(found.map((f) => f.name))];
}

/**
 * The top-level declarations a file makes, definitions rather than only the
 * exports: a helper no one imports is a symbol too, and `exported` says which
 * it is. Source order, each declaration once. CommonJS assignment isn't a
 * declaration, so it makes no symbol here; the names it exports are already
 * in extractExports.
 *
 * Class members and nested functions are extracted too, named by their parent
 * chain ("UserRepo.save", "PaymentService.process.validate"): they are real
 * declarations a question can name, and the database's `name` column carries
 * the qualified identity. They are stored under the existing "function" kind
 * (the schema's kind list is closed), are not module exports (members can't be
 * individually exported in ESM), and are visited exactly once by construction.
 */
function jsDocText(node: Node): string | undefined {
  // ts-morph exposes getJsDocs on declarations that can carry JSDoc.
  const docs = (node as { getJsDocs?: () => { getInnerText(): string }[] }).getJsDocs?.();
  if (!docs || docs.length === 0) return undefined;
  const text = docs.map((d) => d.getInnerText().trim()).filter(Boolean).join("\n").trim();
  return text.length > 0 ? text : undefined;
}

function paramType(p: { getTypeNode?: () => Node | undefined; getType?: () => { getText: () => string } }): string {
  const node = p.getTypeNode?.();
  if (node) return node.getText();
  try { return p.getType?.()?.getText() ?? "unknown"; } catch { return "unknown"; }
}

function enrichDeclaration(
  name: string,
  kind: SymbolKind,
  node: Node,
  exported: boolean,
  defaultExport: boolean,
): Omit<ParsedSymbol, "file"> {
  const out: Omit<ParsedSymbol, "file"> = {
    name,
    kind,
    line: node.getStartLineNumber(),
    endLine: node.getEndLineNumber(),
    exported,
    exportKind: defaultExport ? "default" : exported ? "named" : "none",
  };
  const doc = jsDocText(node);
  if (doc) out.documentation = doc;

  // Function-like declarations carry parameters and a return type.
  const fnLike = node as {
    getParameters?: () => { getName(): string; getTypeNode?: () => Node | undefined; getType?: () => { getText: () => string } }[];
    getReturnTypeNode?: () => Node | undefined;
    getReturnType?: () => { getText: () => string };
  };
  if (typeof fnLike.getParameters === "function") {
    const params = fnLike.getParameters().map((p) => ({ name: p.getName(), type: paramType(p) }));
    out.parameters = params;
    let rt: string | undefined;
    if (typeof fnLike.getReturnTypeNode === "function") rt = fnLike.getReturnTypeNode()?.getText();
    if (!rt && typeof fnLike.getReturnType === "function") {
      try { rt = fnLike.getReturnType().getText(); } catch { rt = undefined; }
    }
    if (rt) out.returnType = rt;
    const paramText = params.map((p) => `${p.name}: ${p.type}`).join(", ");
    out.signature = `${name}(${paramText})${rt ? `: ${rt}` : ""}`;
  } else {
    // Non-function declarations: signature is the first line, trimmed.
    const firstLine = node.getText().split("\n")[0]?.trim();
    if (firstLine) out.signature = firstLine.length > 200 ? firstLine.slice(0, 200) + "…" : firstLine;
  }

  return out;
}

const SYMBOL_SEGMENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export type PropertyDefinerHelper = {
  targetParamIndex: number;
  keyParamIndex: number;
  fnParamIndex: number;
  role: "getter" | "setter" | "method";
};

export type ExtractedAssignment = {
  chain: string[];
  nameNode: Node;
  rhs: Node;
  kind: "function" | "class";
  exported: boolean;
  defaultExport: boolean;
  isMethod: boolean;
};

export type ExtractedPropertyDef = {
  chain: string[];
  keyNode: Node | null;
  extentNode: Node;
  fnNode: Node;
  role: "getter" | "setter" | "method";
  exported: boolean;
};

function isExportsChain(chain: readonly string[]): boolean {
  return chain[0] === "exports" || (chain[0] === "module" && chain[1] === "exports");
}

function isValidSymbolChain(chain: readonly string[]): boolean {
  return chain.length > 0 && chain.every((segment) => SYMBOL_SEGMENT.test(segment));
}

/**
 * Resolves a static member-access chain (`a.b.c`, `Foo.prototype.bar`, `obj['fn']`,
 * `this.router`) into its segment names. Returns null for dynamic/computed keys
 * or call-expression receivers so unresolved dynamic properties are never invented.
 */
export function resolveStaticTargetChain(expr: Node | undefined): string[] | null {
  if (!expr) return null;
  if (Node.isIdentifier(expr)) return [expr.getText()];
  if (expr.getKind() === SyntaxKind.ThisKeyword) return ["this"];
  if (Node.isPropertyAccessExpression(expr)) {
    const base = resolveStaticTargetChain(expr.getExpression());
    return base ? [...base, expr.getName()] : null;
  }
  if (Node.isElementAccessExpression(expr)) {
    const key = literalText(expr.getArgumentExpression());
    if (key === null) return null;
    const base = resolveStaticTargetChain(expr.getExpression());
    return base ? [...base, key] : null;
  }
  return null;
}

function isObjectDefineCall(callee: Node, method: "defineProperty" | "defineProperties"): boolean {
  return (
    Node.isPropertyAccessExpression(callee) &&
    callee.getName() === method &&
    Node.isIdentifier(callee.getExpression()) &&
    callee.getExpression().getText() === "Object"
  );
}

function descriptorRole(propName: string): "getter" | "setter" | "method" | null {
  if (propName === "get") return "getter";
  if (propName === "set") return "setter";
  if (propName === "value") return "method";
  return null;
}

/**
 * Finds local helper functions in `sourceFile` whose body unconditionally
 * delegates to `Object.defineProperty(targetParam, keyParam, { get/set/value: fnParam })`.
 * Purely AST-proven; no helper names are hardcoded.
 */
export function analyzePropertyDefinerHelpers(sourceFile: SourceFile): Map<string, PropertyDefinerHelper> {
  const helpers = new Map<string, PropertyDefinerHelper>();

  const inspectFunction = (name: string, fnNode: Node) => {
    const getParams = (fnNode as { getParameters?: () => Node[] }).getParameters;
    if (typeof getParams !== "function") return;
    const params = getParams.call(fnNode);
    const paramNames: string[] = [];
    for (const p of params) {
      if (!Node.isParameterDeclaration(p)) return;
      const pn = p.getNameNode();
      if (!Node.isIdentifier(pn)) return;
      paramNames.push(pn.getText());
    }
    if (paramNames.length < 3) return;

    const stmts = bodyStatements(fnNode);
    let matched: PropertyDefinerHelper | null = null;
    for (const stmt of stmts) {
      const expr = Node.isExpressionStatement(stmt)
        ? stmt.getExpression()
        : Node.isReturnStatement(stmt)
          ? stmt.getExpression()
          : undefined;
      if (!expr || !Node.isCallExpression(expr)) continue;
      if (!isObjectDefineCall(expr.getExpression(), "defineProperty")) continue;
      const [targetArg, keyArg, descArg] = expr.getArguments();
      if (!targetArg || !keyArg || !descArg) continue;
      if (!Node.isIdentifier(targetArg) || !Node.isIdentifier(keyArg) || !Node.isObjectLiteralExpression(descArg)) continue;
      const targetParamIndex = paramNames.indexOf(targetArg.getText());
      const keyParamIndex = paramNames.indexOf(keyArg.getText());
      if (targetParamIndex < 0 || keyParamIndex < 0) continue;

      let foundInDesc: PropertyDefinerHelper | null = null;
      let ambiguous = false;
      for (const prop of descArg.getProperties()) {
        if (!Node.isPropertyAssignment(prop)) continue;
        const pn = prop.getNameNode();
        const propName = Node.isIdentifier(pn) ? pn.getText() : literalText(pn);
        const role = propName ? descriptorRole(propName) : null;
        if (!role) continue;
        const init = prop.getInitializer();
        if (!init || !Node.isIdentifier(init)) continue;
        const fnParamIndex = paramNames.indexOf(init.getText());
        if (fnParamIndex < 0) continue;
        if (foundInDesc) {
          ambiguous = true;
          break;
        }
        foundInDesc = { targetParamIndex, keyParamIndex, fnParamIndex, role };
      }
      if (!ambiguous && foundInDesc) {
        if (matched) {
          matched = null;
          break;
        }
        matched = foundInDesc;
      }
    }
    if (matched) helpers.set(name, matched);
  };

  for (const stmt of sourceFile.getStatements()) {
    if (Node.isFunctionDeclaration(stmt)) {
      const nameNode = stmt.getNameNode();
      if (nameNode) inspectFunction(nameNode.getText(), stmt);
    } else if (Node.isVariableStatement(stmt)) {
      for (const decl of stmt.getDeclarations()) {
        const nameNode = decl.getNameNode();
        const init = decl.getInitializer();
        if (Node.isIdentifier(nameNode) && init && (Node.isFunctionExpression(init) || Node.isArrowFunction(init))) {
          inspectFunction(nameNode.getText(), init);
        }
      }
    }
  }
  return helpers;
}

export function matchExecutableAssignment(expr: Node): ExtractedAssignment | null {
  if (!Node.isBinaryExpression(expr) || expr.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) return null;
  const rhs = expr.getRight();
  const isClass = Node.isClassExpression(rhs);
  const isFn = Node.isFunctionExpression(rhs) || Node.isArrowFunction(rhs);
  if (!isClass && !isFn) return null;

  const left = expr.getLeft();
  const kind = isClass ? "class" : "function";
  if (isModuleExports(left)) {
    return { chain: ["module", "exports"], nameNode: left, rhs, kind, exported: true, defaultExport: true, isMethod: false };
  }
  if (!Node.isPropertyAccessExpression(left) && !Node.isElementAccessExpression(left)) return null;
  const chain = resolveStaticTargetChain(left);
  if (!chain || chain.length < 2) return null;
  const nameNode = Node.isPropertyAccessExpression(left) ? left.getNameNode() : left.getArgumentExpression()!;
  const exported = isExportsChain(chain);
  return { chain, nameNode, rhs, kind, exported, defaultExport: false, isMethod: !exported };
}

function extractDescriptorMembers(
  descriptor: Node,
  chain: string[],
  keyNode: Node,
  parentExtentNode: Node,
  exported: boolean,
): ExtractedPropertyDef[] {
  if (!Node.isObjectLiteralExpression(descriptor)) return [];
  const members: { prop: Node; fnNode: Node; role: "getter" | "setter" | "method" }[] = [];
  for (const prop of descriptor.getProperties()) {
    const nameNode = (prop as { getNameNode?: () => Node | undefined }).getNameNode?.();
    const propName = nameNode ? (Node.isIdentifier(nameNode) ? nameNode.getText() : literalText(nameNode)) : null;
    const role = propName ? descriptorRole(propName) : null;
    if (!role) continue;
    if (Node.isMethodDeclaration(prop)) {
      members.push({ prop, fnNode: prop, role });
    } else if (Node.isPropertyAssignment(prop)) {
      const init = prop.getInitializer();
      if (init && (Node.isFunctionExpression(init) || Node.isArrowFunction(init))) {
        members.push({ prop, fnNode: init, role });
      }
    }
  }
  if (members.length === 1) {
    const only = members[0]!;
    return [{ chain, keyNode, extentNode: parentExtentNode, fnNode: only.fnNode, role: only.role, exported }];
  }
  return members.map((m) => ({
    chain,
    keyNode: null,
    extentNode: m.prop,
    fnNode: m.fnNode,
    role: m.role,
    exported,
  }));
}

export function matchPropertyDefinitionCall(
  call: Node,
  helpers: ReadonlyMap<string, PropertyDefinerHelper>,
  shadowed?: ReadonlySet<string>,
): ExtractedPropertyDef[] {
  if (!Node.isCallExpression(call)) return [];
  const callee = call.getExpression();
  const args = call.getArguments();

  if (isObjectDefineCall(callee, "defineProperty")) {
    const [targetArg, keyArg, descArg] = args;
    const chain = resolveStaticTargetChain(targetArg);
    const key = literalText(keyArg);
    if (!chain || !key || !keyArg || !descArg) return [];
    return extractDescriptorMembers(descArg, [...chain, key], keyArg, call, isExportsChain(chain));
  }

  if (isObjectDefineCall(callee, "defineProperties")) {
    const [targetArg, descsArg] = args;
    const chain = resolveStaticTargetChain(targetArg);
    if (!chain || !descsArg || !Node.isObjectLiteralExpression(descsArg)) return [];
    const exported = isExportsChain(chain);
    const out: ExtractedPropertyDef[] = [];
    for (const prop of descsArg.getProperties()) {
      if (!Node.isPropertyAssignment(prop)) continue;
      const nameNode = prop.getNameNode();
      const propKey = Node.isIdentifier(nameNode) ? nameNode.getText() : literalText(nameNode);
      const init = prop.getInitializer();
      if (!propKey || !init) continue;
      out.push(...extractDescriptorMembers(init, [...chain, propKey], nameNode, prop, exported));
    }
    return out;
  }

  if (Node.isIdentifier(callee)) {
    const helperName = callee.getText();
    if (shadowed?.has(helperName)) return [];
    const helper = helpers.get(helperName);
    if (!helper) return [];
    const chain = resolveStaticTargetChain(args[helper.targetParamIndex]);
    const keyArg = args[helper.keyParamIndex];
    const key = literalText(keyArg);
    const fnArg = args[helper.fnParamIndex];
    if (!chain || !key || !keyArg || !fnArg) return [];
    if (!Node.isFunctionExpression(fnArg) && !Node.isArrowFunction(fnArg)) return [];
    return [{ chain: [...chain, key], keyNode: keyArg, extentNode: call, fnNode: fnArg, role: helper.role, exported: isExportsChain(chain) }];
  }

  return [];
}

export function extractSymbols(sourceFile: SourceFile): Omit<ParsedSymbol, "file">[] {
  const found: Omit<ParsedSymbol, "file">[] = [];
  const helpers = analyzePropertyDefinerHelpers(sourceFile);
  const seenNameLine = new Set<string>();
  const pushSymbol = (sym: Omit<ParsedSymbol, "file">) => {
    const key = `${sym.name}\0${sym.line}`;
    if (seenNameLine.has(key)) return;
    seenNameLine.add(key);
    found.push(sym);
  };
  collectDeclarations(sourceFile.getStatements(), [], helpers, pushSymbol);
  return found;
}

/** Joins a parent chain into a deterministic qualified name: ["A","b"] -> "A.b". */
function qualify(parents: string[], name: string): string {
  return [...parents, name].join(".");
}

/** The body statements of a function-like node, when it has one. */
function bodyStatements(node: Node): Node[] {
  const fn = node as { getBody?: () => Node | undefined; getBodyText?: () => string };
  if (typeof fn.getBody !== "function") return [];
  const body = fn.getBody();
  if (!body) return [];
  const block = body as { getStatements?: () => Node[] };
  return typeof block.getStatements === "function" ? block.getStatements() : [];
}

export function collectShadowedNames(fnNode: Node, inherited: ReadonlySet<string>): Set<string> {
  const next = new Set(inherited);
  const getParams = (fnNode as { getParameters?: () => Node[] }).getParameters;
  if (typeof getParams === "function") {
    for (const p of getParams.call(fnNode)) {
      if (!Node.isParameterDeclaration(p)) continue;
      const pn = p.getNameNode();
      if (Node.isIdentifier(pn)) next.add(pn.getText());
    }
  }
  for (const stmt of bodyStatements(fnNode)) {
    if (Node.isFunctionDeclaration(stmt) || Node.isClassDeclaration(stmt)) {
      const n = stmt.getNameNode();
      if (n) next.add(n.getText());
    } else if (Node.isVariableStatement(stmt)) {
      for (const decl of stmt.getDeclarations()) {
        const n = decl.getNameNode();
        if (Node.isIdentifier(n)) next.add(n.getText());
      }
    }
  }
  return next;
}

/**
 * Walks nested statements inside functions/methods: collects nested
 * FunctionDeclarations, static property-definition calls (`Object.defineProperty`,
 * verified helpers), and `this.*` / `exports.*` / `module.exports*` assignments.
 * Local `const`/`let`/`var` bindings stay out of the symbol list.
 */
function collectNestedFunctions(
  statements: Node[],
  parents: string[],
  helpers: ReadonlyMap<string, PropertyDefinerHelper>,
  pushSymbol: (sym: Omit<ParsedSymbol, "file">) => void,
  shadowed: ReadonlySet<string> = new Set(),
): void {
  for (const statement of statements) {
    if (Node.isFunctionDeclaration(statement)) {
      const name = statement.getNameNode();
      if (!name) continue;
      // A nested function is a private local: it is never a module export.
      pushSymbol(enrichDeclaration(qualify(parents, name.getText()), "function", statement, false, false));
      collectNestedFunctions(bodyStatements(statement), [...parents, name.getText()], helpers, pushSymbol, collectShadowedNames(statement, shadowed));
    } else if (Node.isExpressionStatement(statement)) {
      const expr = statement.getExpression();
      const assign = matchExecutableAssignment(expr);
      if (assign && (assign.chain[0] === "this" || assign.exported)) {
        const fullChain = assign.exported ? assign.chain : [...parents, ...assign.chain];
        if (isValidSymbolChain(fullChain)) {
          pushSymbol(enrichDeclaration(fullChain.join("."), assign.kind, statement, assign.exported, assign.defaultExport));
          if (assign.kind === "function") {
            collectNestedFunctions(bodyStatements(assign.rhs), fullChain, helpers, pushSymbol, collectShadowedNames(assign.rhs, shadowed));
          }
        }
        continue;
      }
      if (Node.isCallExpression(expr)) {
        for (const def of matchPropertyDefinitionCall(expr, helpers, shadowed)) {
          const fullChain = def.chain[0] === "this" ? [...parents, ...def.chain] : def.chain;
          if (!isValidSymbolChain(fullChain)) continue;
          pushSymbol(enrichDeclaration(fullChain.join("."), "function", def.extentNode, def.exported, false));
          collectNestedFunctions(bodyStatements(def.fnNode), fullChain, helpers, pushSymbol, collectShadowedNames(def.fnNode, shadowed));
        }
      }
    }
  }
}

function collectDeclarations(
  statements: Node[],
  parents: string[],
  helpers: ReadonlyMap<string, PropertyDefinerHelper>,
  pushSymbol: (sym: Omit<ParsedSymbol, "file">) => void,
): void {
  for (const statement of statements) {
    if (Node.isFunctionDeclaration(statement) || Node.isClassDeclaration(statement) || Node.isInterfaceDeclaration(statement) || Node.isTypeAliasDeclaration(statement) || Node.isEnumDeclaration(statement)) {
      const exported = statement.hasExportKeyword();
      const kind: SymbolKind = Node.isFunctionDeclaration(statement)
        ? "function"
        : Node.isClassDeclaration(statement)
          ? "class"
          : Node.isInterfaceDeclaration(statement)
            ? "interface"
            : Node.isTypeAliasDeclaration(statement)
              ? "type"
              : "enum";
      if (statement.hasDefaultKeyword()) {
        pushSymbol(enrichDeclaration(qualify(parents, "default"), kind, statement, true, true));
        continue;
      }
      const name = statement.getNameNode();
      if (name) {
        const qualified = qualify(parents, name.getText());
        pushSymbol(enrichDeclaration(qualified, kind, statement, exported, false));
        // Function declarations recurse into their bodies so nested functions
        // join the parent chain. Classes carry their members below.
        if (kind === "function") {
          collectNestedFunctions(bodyStatements(statement), [...parents, name.getText()], helpers, pushSymbol);
        } else if (kind === "class") {
          collectClassMembers(statement, parents, helpers, pushSymbol);
        }
      }
    } else if (Node.isModuleDeclaration(statement) && Node.isIdentifier(statement.getNameNode())) {
      pushSymbol(enrichDeclaration(qualify(parents, statement.getName()), "namespace", statement, statement.hasExportKeyword(), false));
    } else if (Node.isVariableStatement(statement)) {
      const exported = statement.hasExportKeyword();
      const kind: SymbolKind = statement.getDeclarationList().getFlags() & ts.NodeFlags.Const
        ? "const"
        : statement.getDeclarationList().getFlags() & ts.NodeFlags.Let
          ? "let"
          : "var";
      for (const declaration of statement.getDeclarations()) {
        const name = declaration.getNameNode();
        if (Node.isIdentifier(name)) {
          pushSymbol(enrichDeclaration(qualify(parents, name.getText()), kind, declaration, exported, false));
          // An object-literal initializer makes the binding a namespace-like
          // object: its methods are declarations a question can name
          // ("registry.register"), extracted under the same member rules.
          const initializer = declaration.getInitializer();
          if (initializer && Node.isObjectLiteralExpression(initializer)) {
            collectObjectMembers(initializer, [...parents, name.getText()], helpers, pushSymbol, false);
          } else if (initializer && (Node.isFunctionExpression(initializer) || Node.isArrowFunction(initializer))) {
            collectNestedFunctions(bodyStatements(initializer), [...parents, name.getText()], helpers, pushSymbol);
          }
        } else {
          for (const element of name.getDescendantsOfKind(SyntaxKind.BindingElement)) {
            const bound = element.getNameNode();
            if (Node.isIdentifier(bound)) {
              pushSymbol(enrichDeclaration(qualify(parents, bound.getText()), kind, element, exported, false));
            }
          }
        }
      }
    } else if (Node.isExpressionStatement(statement)) {
      const expr = statement.getExpression();
      const assign = matchExecutableAssignment(expr);
      if (assign) {
        const fullChain = [...parents, ...assign.chain];
        if (isValidSymbolChain(fullChain)) {
          pushSymbol(enrichDeclaration(fullChain.join("."), assign.kind, statement, assign.exported, assign.defaultExport));
          if (assign.kind === "function") {
            collectNestedFunctions(bodyStatements(assign.rhs), fullChain, helpers, pushSymbol);
          } else if (assign.kind === "class") {
            collectClassMembers(assign.rhs, parents, helpers, pushSymbol, assign.chain.join("."));
          }
        }
        continue;
      }
      if (Node.isBinaryExpression(expr) && expr.getOperatorToken().getKind() === SyntaxKind.EqualsToken) {
        const right = expr.getRight();
        const leftChain = resolveStaticTargetChain(expr.getLeft());
        if (leftChain && Node.isObjectLiteralExpression(right) && isExportsChain(leftChain)) {
          const fullChain = [...parents, ...leftChain];
          if (isValidSymbolChain(fullChain)) {
            collectObjectMembers(right, fullChain, helpers, pushSymbol, true);
          }
          continue;
        }
      }
      if (Node.isCallExpression(expr)) {
        for (const def of matchPropertyDefinitionCall(expr, helpers)) {
          const fullChain = [...parents, ...def.chain];
          if (!isValidSymbolChain(fullChain)) continue;
          pushSymbol(enrichDeclaration(fullChain.join("."), "function", def.extentNode, def.exported, false));
          collectNestedFunctions(bodyStatements(def.fnNode), fullChain, helpers, pushSymbol);
        }
      }
    }
  }
}

/**
 * Class members: methods (including overloads and static methods, whatever
 * their access modifiers) and get/set accessors become "function" symbols
 * named by the class, e.g. "UserRepo.save". Constructors are not extracted.
 */
function collectClassMembers(
  cls: Node,
  parents: string[],
  helpers: ReadonlyMap<string, PropertyDefinerHelper>,
  pushSymbol: (sym: Omit<ParsedSymbol, "file">) => void,
  overrideClassName?: string,
): void {
  const members = (cls as { getMembers?: () => Node[] }).getMembers?.() ?? [];
  const className = overrideClassName ?? ((cls as { getName?: () => string | undefined }).getName?.() ?? "");
  if (!className) return;
  const classChain = overrideClassName ? [...parents, ...overrideClassName.split(".")] : [...parents, className];
  for (const member of members) {
    if (Node.isMethodDeclaration(member)) {
      const methodName = member.getNameNode();
      if (!Node.isIdentifier(methodName)) continue;
      const qualified = qualify(classChain, methodName.getText());
      // ts-morph folds overload signatures into their implementation member;
      // each signature is its own declaration at its own line, so they are
      // extracted explicitly before it.
      for (const overload of member.getOverloads?.() ?? []) {
        pushSymbol(enrichDeclaration(qualified, "function", overload, false, false));
      }
      pushSymbol(enrichDeclaration(qualified, "function", member, false, false));
      collectNestedFunctions(bodyStatements(member), [...classChain, methodName.getText()], helpers, pushSymbol);
    } else if (Node.isGetAccessorDeclaration(member) || Node.isSetAccessorDeclaration(member)) {
      const accName = member.getNameNode();
      const nameText = Node.isIdentifier(accName) ? accName.getText() : literalText(accName);
      if (!nameText || !SYMBOL_SEGMENT.test(nameText)) continue;
      const qualified = qualify(classChain, nameText);
      pushSymbol(enrichDeclaration(qualified, "function", member, false, false));
      collectNestedFunctions(bodyStatements(member), [...classChain, nameText], helpers, pushSymbol);
    }
  }
}

/**
 * Object-literal members: shorthand methods ("register() {}"), function values
 * ("lookup: function () {}"), arrow values ("count: () => 0"), and get/set
 * accessors. Computed/dynamic keys are skipped.
 */
function collectObjectMembers(
  literal: Node,
  parents: string[],
  helpers: ReadonlyMap<string, PropertyDefinerHelper>,
  pushSymbol: (sym: Omit<ParsedSymbol, "file">) => void,
  exported: boolean,
): void {
  const properties = (literal as { getProperties?: () => Node[] }).getProperties?.() ?? [];
  for (const property of properties) {
    const nameNode = (property as { getNameNode?: () => Node | undefined }).getNameNode?.();
    const memberName = nameNode ? (Node.isIdentifier(nameNode) ? nameNode.getText() : literalText(nameNode)) : null;
    if (!memberName || !SYMBOL_SEGMENT.test(memberName)) continue;
    if (Node.isMethodDeclaration(property) || Node.isGetAccessorDeclaration(property) || Node.isSetAccessorDeclaration(property)) {
      pushSymbol(enrichDeclaration(qualify(parents, memberName), "function", property, exported, false));
      collectNestedFunctions(bodyStatements(property), [...parents, memberName], helpers, pushSymbol);
    } else if (Node.isPropertyAssignment(property)) {
      const initializer = property.getInitializer();
      if (initializer && (Node.isFunctionExpression(initializer) || Node.isArrowFunction(initializer))) {
        pushSymbol(enrichDeclaration(qualify(parents, memberName), "function", property, exported, false));
        collectNestedFunctions(bodyStatements(initializer), [...parents, memberName], helpers, pushSymbol);
      }
    }
  }
}

// `module.exports = <value>` exports a and b. Anything else, including an
// object with a spread or a computed key, is one value whose names aren't all
// written here, so it's recorded as that value rather than as a partial list.
function addWholeModule(value: Node, add: (name: string, at: Node) => void): void {
  if (Node.isObjectLiteralExpression(value)) {
    const names: { name: string; at: Node }[] = [];
    for (const property of value.getProperties()) {
      if (Node.isSpreadAssignment(property)) return add(WHOLE_MODULE, value);
      const nameNode = property.getNameNode();
      const name = Node.isIdentifier(nameNode) ? nameNode.getText() : literalText(nameNode);
      if (name === null) return add(WHOLE_MODULE, value);
      names.push({ name, at: property });
    }
    for (const n of names) add(n.name, n.at);
    return;
  }
  add(WHOLE_MODULE, value);
}

function isModuleExports(node: Node): boolean {
  return (
    Node.isPropertyAccessExpression(node) &&
    node.getName() === "exports" &&
    Node.isIdentifier(node.getExpression()) &&
    node.getExpression().getText() === "module"
  );
}

function literalText(node: Node | undefined): string | null {
  if (node && (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node))) return node.getLiteralValue();
  return null;
}

export type RawCall = {
  /** Callee expression text as written, e.g. "foo", "obj.method", "new Bar". */
  callee: string;
  line: number;
  constructor: boolean;
};

/**
 * Call sites in a file: every CallExpression and NewExpression, except the
 * import()/require() calls already captured by extractImports. Nested calls
 * are recorded individually. The enclosing caller symbol and the target file
 * are resolved by the parser afterwards.
 */
export function extractCalls(sourceFile: SourceFile): RawCall[] {
  const found: RawCall[] = [];
  const seen = new Set<string>();
  const add = (callee: string, line: number, constructor: boolean) => {
    const key = `${callee}\0${line}\0${constructor}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ callee, line, constructor });
  };

  for (const ne of sourceFile.getDescendantsOfKind(SyntaxKind.NewExpression)) {
    add(ne.getExpression().getText(), ne.getStartLineNumber(), true);
  }
  for (const call of sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (callee.getKind() === SyntaxKind.ImportKeyword) continue;
    if (Node.isIdentifier(callee) && callee.getText() === "require") continue;
    add(callee.getText(), call.getStartLineNumber(), false);
  }

  found.sort((a, b) => a.line - b.line);
  return found;
}

function isTypeOnlyClause(clause: ImportClause): boolean {
  if (clause.isTypeOnly()) return true;
  // `import { type A, type B } from` erases entirely; one value binding keeps it.
  if (clause.getDefaultImport() || clause.getNamespaceImport()) return false;
  return allTypeOnly(clause.getNamedImports());
}

function allTypeOnly(specifiers: { isTypeOnly(): boolean }[]): boolean {
  return specifiers.length > 0 && specifiers.every((specifier) => specifier.isTypeOnly());
}
