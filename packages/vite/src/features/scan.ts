/**
 * The feature scan of one module, on its AST. No text pattern.
 *
 * A call of `defineScene` turns `scenes` on, a call of `onPreload` turns `scenePreload` on.
 * Names are followed by name, not by scope: an import from any source, an alias, a member,
 * a bare auto-imported name, a local or a shadowed one all count. That can only turn a flag on.
 * The third argument of a `defineScene` call turns on the option flags it sets. One the scan
 * cannot read turns the four on, marked `doubt`.
 * The scene navigator (the result of `useScenes()`, `sceneRuntimeOf()`, `inject("scenes")`,
 * `tryInject("scenes")` or `useService("scenes")`) is followed as a value: each one turns
 * `sceneNavigation` on, and `push` and `back` turn `sceneHistory` on. A navigator that leaves
 * the code the scan can read turns both on too, marked `doubt`. `watchService("scenes", cb)` of
 * `@gwenjs/kit` turns `sceneNavigation` on and `sceneHistory` on as a `doubt`: `cb` gets the navigator.
 * `holdSimulation` turns `simulationHold` on, read by its name outside types.
 */
import type { Node, Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { isScriptModule, lineColumn, parseModule, pathWithoutQuery } from "../pipeline/parse.js";
import { declaredUses, ruleMayMatch } from "./declared.js";
import type { DeclaredRule, FeatureUse } from "./names.js";
import { literalKey, sceneOptionUses, type Found } from "./scene-options.js";

type Api =
  | "defineScene"
  | "onPreload"
  | "useScenes"
  | "sceneRuntimeOf"
  | "useService"
  | "watchService"
  | "inject"
  | "tryInject";

const APIS: readonly Api[] = [
  "defineScene",
  "onPreload",
  "useScenes",
  "sceneRuntimeOf",
  "useService",
  "watchService",
  "inject",
  "tryInject",
];

/** `inject` and `tryInject` are methods: their bare name is no source, a member or an alias is. */
const BARE: readonly Api[] = APIS.filter((api) => api !== "inject" && api !== "tryInject");

function apiOf(name: string | null): Api | null {
  return APIS.find((api) => api === name) ?? null;
}

/** True for the functions that give the scene navigator, or can: `useService("scenes")`. */
function isNavigatorApi(api: Api): boolean {
  return api !== "defineScene" && api !== "onPreload";
}

/** True for the functions that read a service from a key, `watchService` into a callback. */
function isKeyed(api: Api): boolean {
  return api === "useService" || api === "watchService" || api === "inject" || api === "tryInject";
}

const HOLD = "holdSimulation";

/** A module with none of these words has no use the scan can find: it is not parsed. */
const TRIGGERS: readonly string[] = [...APIS, HOLD, "Inject"];

/** True when the text of a module can hold a use: a cheap test before the parse. */
export function mayUseFeatures(code: string): boolean {
  return TRIGGERS.some((word) => code.includes(word));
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

/** Parents that read a value and keep nothing of it. */
const INERT = new Set([
  "ExpressionStatement",
  "UnaryExpression",
  "BinaryExpression",
  "IfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

interface ModuleFacts {
  readonly parents: Map<Node, Node>;
  /** Identifier nodes that read a value, by name. */
  readonly references: Map<string, Node[]>;
  readonly members: Node[];
  readonly patterns: Node[];
  /** The word `holdSimulation`, as an identifier or a whole string, outside types. */
  readonly holds: Node[];
}

/** True for an identifier that names a property or a specifier: not a read of a value. */
function isNameOnly(node: Node, parent: Node | null): boolean {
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
    case "ImportSpecifier":
    case "ImportDefaultSpecifier":
    case "ImportNamespaceSpecifier":
    case "ExportSpecifier":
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
    holds: [],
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
          if (node.name === HOLD) facts.holds.push(node);
          if (declared.has(node) || isNameOnly(node, parent)) return;
          const list = facts.references.get(node.name);
          if (list === undefined) facts.references.set(node.name, [node]);
          else list.push(node);
          return;
        }
        case "Literal":
          if (node.value === HOLD) facts.holds.push(node);
          return;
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
  /** Names that hold the scene navigator. */
  private readonly navigators = new Set<string>();
  /** Names waiting for a pass over their references. */
  private readonly queue: string[] = [];

  constructor(
    private readonly program: Program,
    private readonly facts: ModuleFacts,
  ) {}

  run(): void {
    for (const api of BARE) this.alias(api, api);
    this.readImports();
    for (const node of this.facts.holds) this.use("simulationHold", node, "`holdSimulation`");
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
    this.readExports();
  }

  private use(feature: string, node: Node, what: string, doubt = false): void {
    this.found.push({ feature, at: node.start, what, doubt });
  }

  private alias(name: string, api: Api | null): void {
    if (api === null || this.aliases.has(name)) return;
    this.aliases.set(name, api);
    this.queue.push(name);
  }

  private navigator(name: string): void {
    if (this.navigators.has(name)) return;
    this.navigators.add(name);
    this.queue.push(name);
  }

  /** The navigator leaves the code the scan can read: `sceneNavigation` and `sceneHistory` stay on, marked `doubt`. */
  private doubt(node: Node, what: string): void {
    this.use("sceneNavigation", node, what, true);
    this.use("sceneHistory", node, what, true);
  }

  private readImports(): void {
    for (const statement of this.program.body) {
      if (statement.type !== "ImportDeclaration" || statement.importKind === "type") continue;
      for (const spec of statement.specifiers) {
        if (spec.type !== "ImportSpecifier" || spec.importKind === "type") continue;
        this.alias(spec.local.name, apiOf(nameOf(spec.imported)));
      }
    }
  }

  /**
   * Exports, once every navigator and alias is known: a navigator, or a function that gives it
   * under another name, leaves the module.
   */
  private readExports(): void {
    for (const statement of this.program.body) {
      if (statement.type !== "ExportNamedDeclaration" || statement.exportKind === "type") continue;
      for (const spec of statement.specifiers) {
        const local = nameOf(spec.local);
        // With a source the local name is the imported one. Without, it is a binding of this module.
        if (statement.source === null && this.navigators.has(local)) {
          this.doubt(spec, "a scene navigator exported by its module");
          continue;
        }
        const api = statement.source === null ? this.aliases.get(local) : apiOf(local);
        if (api === undefined || api === null || !isNavigatorApi(api)) continue;
        if (nameOf(spec.exported) !== api)
          this.doubt(spec, `\`${api}\` exported under another name`);
      }
    }
  }

  /** True when `declarator` is a top-level `export const|let|var`. */
  private isExported(declarator: Node): boolean {
    const declaration = this.facts.parents.get(declarator);
    const outer = declaration === undefined ? undefined : this.facts.parents.get(declaration);
    return outer?.type === "ExportNamedDeclaration";
  }

  /** `x.inject("scenes")`, `x.tryInject("scenes")`, `useService("scenes")` and `watchService("scenes", cb)` give the navigator. */
  private readKeyed(api: Api, call: Node): void {
    if (call.type !== "CallExpression") return;
    const key = call.arguments[0];
    if (key === undefined) return;
    const text = literalKey(key);
    // `watchService("scenes", cb)` hands the navigator to `cb`: a use, and it leaves the code read.
    if (text === "scenes" && api === "watchService") {
      this.use("sceneNavigation", call, "`watchService()` on the scene navigator");
      this.use("sceneHistory", call, "the scene navigator goes to a callback", true);
    } else if (text === "scenes") this.navigatorValue(call);
    else if (text === null) this.doubt(call, `\`${api}()\` with a key the scan cannot read`);
  }

  /** `const { defineScene: ds } = anything`: `ds` is the function. */
  private readPattern(pattern: Node): void {
    if (pattern.type !== "ObjectPattern") return;
    for (const property of pattern.properties) {
      if (property.type !== "Property" || property.computed) continue;
      const api = apiOf(property.key.type === "Identifier" ? property.key.name : null);
      if (api === null) continue;
      if (property.value.type === "Identifier") this.alias(property.value.name, api);
    }
  }

  private readReferences(name: string): void {
    const api = this.aliases.get(name);
    const nodes = this.facts.references.get(name) ?? [];
    for (const node of nodes) {
      if (api !== undefined) this.apiReference(api, node);
      if (this.navigators.has(name)) this.navigatorValue(node);
    }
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

  private apiReference(api: Api, node: Node): void {
    const { value, parent } = this.receiver(node);
    if (parent === null) return;
    if (parent.type === "CallExpression" && parent.callee === value) {
      if (api === "defineScene") {
        this.use("scenes", parent, "`defineScene()`");
        this.found.push(...sceneOptionUses(parent));
      } else if (api === "onPreload") this.use("scenePreload", parent, "`onPreload()`");
      else if (isKeyed(api)) this.readKeyed(api, parent);
      else this.navigatorValue(parent);
    } else if (
      parent.type === "VariableDeclarator" &&
      parent.init === value &&
      parent.id.type === "Identifier"
    ) {
      if (isNavigatorApi(api) && this.isExported(parent)) {
        this.doubt(parent, `\`${api}\` exported by its module`);
      }
      this.alias(parent.id.name, api);
    } else if (isNavigatorApi(api) && !INERT.has(parent.type)) {
      this.doubt(node, `\`${api}\` is used as a value`);
    }
  }

  /** `node` holds the scene navigator. Reads what is done with it. */
  private navigatorValue(node: Node): void {
    this.use("sceneNavigation", node, "the scene navigator");
    const { value, parent } = this.receiver(node);
    if (parent === null || INERT.has(parent.type)) return;
    switch (parent.type) {
      case "MemberExpression": {
        if (parent.object !== value) break;
        const name = memberName(parent);
        if (name === null) this.doubt(parent, "a navigator method the scan cannot read");
        else if (name === "push" || name === "back") {
          this.use("sceneHistory", parent, `\`${name}()\` on the scene navigator`);
        }
        return;
      }
      case "VariableDeclarator":
        if (parent.init !== value) return;
        if (this.isExported(parent)) this.doubt(parent, "a scene navigator exported by its module");
        if (parent.id.type === "Identifier") this.navigator(parent.id.name);
        else this.navigatorPattern(parent.id);
        return;
      case "AssignmentExpression":
        if (parent.left === value) return;
        if (parent.left.type === "Identifier") {
          this.navigator(parent.left.name);
          return;
        }
        break;
      case "LogicalExpression":
        this.navigatorValue(parent);
        return;
      case "ConditionalExpression":
        if (parent.test !== value) this.navigatorValue(parent);
        return;
      default:
    }
    this.doubt(node, "the scene navigator leaves the code the scan can read");
  }

  /** `const { push, back } = navigator`. */
  private navigatorPattern(pattern: Node): void {
    if (pattern.type !== "ObjectPattern") {
      this.doubt(pattern, "the scene navigator is destructured");
      return;
    }
    for (const property of pattern.properties) {
      if (property.type === "RestElement") {
        this.doubt(property, "the scene navigator is destructured with a rest");
        continue;
      }
      const name = property.computed
        ? literalKey(property.key)
        : property.key.type === "Identifier"
          ? property.key.name
          : literalKey(property.key);
      if (name === null) this.doubt(property, "a navigator method the scan cannot read");
      else if (name === "push" || name === "back") {
        this.use("sceneHistory", property, `\`${name}()\` on the scene navigator`);
      }
    }
  }
}

/**
 * The uses of optional features in one parsed module, in source order, one per feature and line.
 * `rules` are the rules the modules declare, already narrowed to this module.
 */
export function scanProgram(
  program: Program,
  code: string,
  file: string,
  rules: readonly DeclaredRule[] = [],
): FeatureUse[] {
  const scan = new Scan(program, collect(program));
  scan.run();
  const found = [...scan.found, ...declaredUses(program, rules)];
  const seen = new Set<string>();
  const uses: FeatureUse[] = [];
  for (const one of found.sort((a, b) => a.at - b.at)) {
    const line = lineColumn(code, one.at).line;
    const key = `${one.feature}:${line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uses.push({ feature: one.feature, what: one.what, file, line, doubt: one.doubt });
  }
  return uses;
}

/**
 * The packages that run the optional features: none of their own modules is a use of one. `kit`
 * reads a service by the key its caller gives (`watchService`), which the scan cannot read.
 */
const ENGINE_PACKAGES: ReadonlySet<string> = new Set(["@gwenjs/core", "@gwenjs/kit"]);

/**
 * The uses of optional features in the text of one module. `id` is the module id, a query allowed.
 * `rules` are the rules of the modules that apply to this one. `owner` is the package of the module.
 * An engine package is the runtime of the features, not a game that uses them: the `useScenes` of
 * `@gwenjs/core` reads `inject("scenes")`, and a use found there would turn a feature on for every
 * build. `own` are the features the package of the module declares rules for: its own runtime does
 * not turn them on, only the game does. Its uses of other features stay. A module the parser
 * refuses fails the build (`VITE:TRANSFORM_PARSE_FAILED`).
 */
export function featureUsesIn(
  code: string,
  id: string,
  rules: readonly DeclaredRule[] = [],
  owner?: string,
  own: ReadonlySet<string> = new Set(),
): FeatureUse[] {
  if ((owner !== undefined && ENGINE_PACKAGES.has(owner)) || !isScriptModule(id)) return [];
  const active = rules.filter((rule) => ruleMayMatch(code, rule.rule));
  if (!mayUseFeatures(code) && active.length === 0) return [];
  const uses = scanProgram(parseModule(id, code).program, code, pathWithoutQuery(id), active);
  return own.size === 0 ? uses : uses.filter((use) => !own.has(use.feature));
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
