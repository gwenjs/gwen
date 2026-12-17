/**
 * The feature scan of one module, on its AST. No text pattern.
 *
 * A use the scan can read turns its flag on. A use it cannot read (a spread, a computed key,
 * a value that leaves the module) turns the flags it could set on too, marked `doubt`.
 *
 * Names are followed by name, not by scope: a shadowed name counts as the framework one.
 * That can only turn a flag on.
 */
import type { Node, Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { isScriptModule, lineColumn, parseModule, pathWithoutQuery } from "../pipeline/parse.js";
import type { FeatureUse } from "./names.js";
import { literalKey, sceneOptionUses, type Found, SCENE_OPTION_FEATURES } from "./scene-options.js";

type Api = "defineScene" | "onPreload";

const APIS: readonly Api[] = ["defineScene", "onPreload"];

function apiOf(name: string | null): Api | null {
  if (name === "defineScene" || name === "onPreload") return name;
  return null;
}

/** A module with none of these words has no use the scan can find: it is not parsed. */
export function mayUseFeatures(code: string): boolean {
  return APIS.some((word) => code.includes(word));
}

/** TypeScript nodes that hold a value expression. Every other `TS*` node is a type: skipped. */
const TS_VALUE_NODES = new Set([
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
  "TSEnumDeclaration",
  "TSEnumBody",
  "TSEnumMember",
  "TSModuleDeclaration",
  "TSModuleBlock",
  "TSExportAssignment",
  "TSParameterProperty",
]);

/** Wrappers that give their inner value to their parent unchanged. */
const TRANSPARENT = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "ChainExpression",
  "AwaitExpression",
]);

interface ModuleFacts {
  readonly parents: Map<Node, Node>;
  /** Identifier nodes that read a value, by name. */
  readonly references: Map<string, Node[]>;
  readonly members: Node[];
  readonly patterns: Node[];
}

/** True for an identifier that names a property or a specifier: not a read of a value. */
function isNameOnly(node: Node, parent: Node | null, facts: ModuleFacts): boolean {
  if (parent === null) return false;
  switch (parent.type) {
    case "MemberExpression":
      return parent.property === node && !parent.computed;
    case "Property":
      return parent.key === node && !parent.computed && !parent.shorthand;
    case "MethodDefinition":
    case "PropertyDefinition":
      return parent.key === node && !parent.computed;
    case "VariableDeclarator":
      return parent.id === node;
    case "ExportSpecifier": {
      // `export { local as exported }` reads `local`, unless it re-exports from another module.
      const declaration = facts.parents.get(parent);
      const fromSource =
        declaration?.type === "ExportNamedDeclaration" && declaration.source !== null;
      return parent.local !== node || fromSource;
    }
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
      return true;
    default:
      return false;
  }
}

/** The identifiers a function declares: its name and its parameters. A declaration is not a read. */
function declaredBy(node: Node): object[] {
  const names: object[] = [];
  switch (node.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      names.push(...node.params);
      if (node.id !== null && node.id !== undefined) names.push(node.id);
      break;
    case "ObjectPattern":
      for (const property of node.properties) {
        if (property.type === "Property") names.push(property.key, property.value);
        else names.push(property);
      }
      break;
    default:
  }
  return names;
}

function collect(program: Program): ModuleFacts {
  const facts: ModuleFacts = {
    parents: new Map(),
    references: new Map(),
    members: [],
    patterns: [],
  };
  const declared = new Set<object>();
  walk(program, {
    enter(node, parent) {
      if (node.type.startsWith("TS") && !TS_VALUE_NODES.has(node.type)) {
        this.skip();
        return;
      }
      if (parent !== null) facts.parents.set(node, parent);
      for (const name of declaredBy(node)) declared.add(name);
      switch (node.type) {
        case "Identifier": {
          if (declared.has(node) || isNameOnly(node, parent, facts)) return;
          const list = facts.references.get(node.name);
          if (list === undefined) facts.references.set(node.name, [node]);
          else list.push(node);
          return;
        }
        case "MemberExpression":
          facts.members.push(node);
          return;
        case "ObjectPattern":
          facts.patterns.push(node);
          return;
        default:
      }
    },
  });
  return facts;
}

/** The property name of a member access, or null when it is computed from a value. */
function memberName(node: Node): string | null {
  if (node.type !== "MemberExpression") return null;
  if (!node.computed) return node.property.type === "Identifier" ? node.property.name : null;
  return literalKey(node.property);
}

function nameOf(node: { readonly name?: string; readonly value?: unknown }): string {
  if (typeof node.name === "string") return node.name;
  return typeof node.value === "string" ? node.value : "";
}

class Scan {
  readonly found: Found[] = [];
  private readonly aliases = new Map<string, Api>();
  /** Names waiting for a pass over their references. */
  private readonly queue: string[] = [];

  constructor(
    private readonly program: Program,
    private readonly facts: ModuleFacts,
  ) {}

  run(): void {
    for (const api of APIS) this.alias(api, api);
    for (const statement of this.program.body) {
      if (statement.type !== "ImportDeclaration" || statement.importKind === "type") continue;
      for (const spec of statement.specifiers) {
        if (spec.type !== "ImportSpecifier" || spec.importKind === "type") continue;
        this.alias(spec.local.name, apiOf(nameOf(spec.imported)));
      }
    }
    for (const pattern of this.facts.patterns) this.readPattern(pattern);
    for (const member of this.facts.members) {
      const api = apiOf(memberName(member));
      if (api !== null) this.apiReference(api, member);
    }
    // A name is queued once. Its pass can queue new names (an alias of an alias).
    for (let index = 0; index < this.queue.length; index += 1) {
      const name = this.queue[index];
      if (name !== undefined) this.readReferences(name);
    }
  }

  private use(feature: string, node: Node, what: string, doubt = false): void {
    this.found.push({ feature, at: node.start, what, doubt });
  }

  private alias(name: string, api: Api | null): void {
    if (api === null || this.aliases.has(name)) return;
    this.aliases.set(name, api);
    this.queue.push(name);
  }

  /** `const { defineScene: ds } = anything`: `ds` is the function. */
  private readPattern(pattern: Node): void {
    if (pattern.type !== "ObjectPattern") return;
    for (const property of pattern.properties) {
      if (property.type !== "Property" || property.computed) continue;
      const api = apiOf(property.key.type === "Identifier" ? property.key.name : null);
      if (api === null) continue;
      if (property.value.type === "Identifier") this.alias(property.value.name, api);
      else this.escape(api, property, "is destructured into a pattern");
    }
  }

  private readReferences(name: string): void {
    const api = this.aliases.get(name);
    if (api === undefined) return;
    for (const node of this.facts.references.get(name) ?? []) this.apiReference(api, node);
  }

  /** The node that receives the value of `node`, past the wrappers that change nothing. */
  private receiver(node: Node): { value: Node; parent: Node | null } {
    let value = node;
    let parent = this.facts.parents.get(value) ?? null;
    while (parent !== null && TRANSPARENT.has(parent.type)) {
      value = parent;
      parent = this.facts.parents.get(value) ?? null;
    }
    return { value, parent };
  }

  /** The framework function leaves the code the scan can read. */
  private escape(api: Api, node: Node, how: string): void {
    const what = `\`${api}\` ${how}`;
    if (api === "onPreload") this.use("scenePreload", node, what);
    else for (const feature of SCENE_OPTION_FEATURES) this.use(feature, node, what, true);
  }

  /** True for a declarator of `export const x = ...`. */
  private isExported(declarator: Node): boolean {
    const declaration = this.facts.parents.get(declarator);
    if (declaration === undefined) return false;
    return this.facts.parents.get(declaration)?.type === "ExportNamedDeclaration";
  }

  private apiReference(api: Api, node: Node): void {
    if (api === "defineScene") this.use("scenes", node, "`defineScene`");
    const { value, parent } = this.receiver(node);
    if (parent === null || parent.type === "ExpressionStatement") return;
    if (parent.type === "CallExpression" && parent.callee === value) {
      if (api === "defineScene") this.found.push(...sceneOptionUses(parent));
      else this.use("scenePreload", parent, "`onPreload()`");
      return;
    }
    if (parent.type === "VariableDeclarator" && parent.init === value) {
      if (parent.id.type === "Identifier") {
        this.alias(parent.id.name, api);
        if (this.isExported(parent)) this.escape(api, node, "is exported");
        return;
      }
    }
    this.escape(api, node, "is used as a value");
  }
}

/** The uses of optional features in one parsed module, in source order, one per feature and line. */
export function scanProgram(program: Program, code: string, file: string): FeatureUse[] {
  const scan = new Scan(program, collect(program));
  scan.run();
  const seen = new Set<string>();
  const uses: FeatureUse[] = [];
  for (const one of scan.found.sort((a, b) => a.at - b.at)) {
    const line = lineColumn(code, one.at).line;
    const key = `${one.feature}:${line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uses.push({ feature: one.feature, what: one.what, file, line, doubt: one.doubt });
  }
  return uses;
}

/**
 * The uses of optional features in the text of one module. `id` is the module id, a query allowed.
 * A module the parser refuses fails the build (`VITE:TRANSFORM_PARSE_FAILED`).
 */
export function featureUsesIn(code: string, id: string): FeatureUse[] {
  if (!isScriptModule(id) || !mayUseFeatures(code)) return [];
  return scanProgram(parseModule(id, code).program, code, pathWithoutQuery(id));
}

/** The modules `code` imports or re-exports, and the literal targets of its `import()`. */
export function importSourcesOf(code: string, id: string): string[] {
  // A virtual module has no extension: it is plain JavaScript.
  const { program } = parseModule(isScriptModule(id) ? id : `${pathWithoutQuery(id)}.js`, code);
  const sources = new Set<string>();
  walk(program, {
    enter(node) {
      if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration") {
        sources.add(node.source.value);
      } else if (node.type === "ExportNamedDeclaration" && node.source !== null) {
        sources.add(node.source.value);
      } else if (node.type === "ImportExpression" && node.source.type === "Literal") {
        if (typeof node.source.value === "string") sources.add(node.source.value);
      }
    },
  });
  return [...sources];
}
