/**
 * The feature scan of one module, on its AST. No text pattern.
 *
 * A call of `defineScene` turns `scenes` on, a call of `onPreload` turns `scenePreload` on.
 * Names are followed by name, not by scope: an import from any source, an alias, a member,
 * a bare auto-imported name, a local or a shadowed one all count. That can only turn a flag on.
 * A renamed import is the exception: its short name counts only where it means the import. Where
 * the scan cannot decide that, the use counts, marked `doubt`.
 * The third argument of a `defineScene` call turns on the option flags it sets. One the scan
 * cannot read turns the four on, marked `doubt`. The options given to a function of a package
 * that says where they are count too (`definer.ts`).
 * The scene navigator (the result of `useScenes()`, `sceneRuntimeOf()`, `inject("scenes")`,
 * `tryInject("scenes")` or `useService("scenes")`) is followed as a value: each one turns
 * `sceneNavigation` on, and `push` and `back` turn `sceneHistory` on. A navigator that leaves
 * the code the scan can read turns both on too, marked `doubt`. `watchService("scenes", cb)` of
 * `@gwenjs/kit` turns `sceneNavigation` on and `sceneHistory` on as a `doubt`: `cb` gets the navigator.
 * `holdSimulation` turns `simulationHold` on, read by its name outside types.
 * `spawn`, `acquire` and `x.add` are read by name for their place (`place-3d.ts`), when a rule asks.
 * In a package module each use carries when it counts (`reach.ts`), when the caller asks for it.
 */
import type { Node, Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { isScriptModule, lineColumn, parseModule, pathWithoutQuery } from "../pipeline/parse.js";
import { declaredUses, ruleMayMatch } from "./declared.js";
import { definerUses, type ModuleDefiners } from "./definer.js";
import { importReferences, type ImportReference } from "./import-references.js";
import { methodSites } from "./method-rule.js";
import type { DeclaredRule, FeatureUse, Held, Tie } from "./names.js";
import { heldBy, passedOn } from "./pass-on.js";
import { mayPlace, placeUses } from "./place-3d.js";
import type { ReachAt } from "./reach.js";
import { INERT, literalKey, sceneOptionUses, WRAPPERS, type Found } from "./scene-options.js";

/** What the scan marks in a module: see `scanProgram`. */
export type Marks = boolean | "held";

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

/** What the receiver of a value is read past. */
const TRANSPARENT: ReadonlySet<string> = new Set([...WRAPPERS, "AwaitExpression"]);

export interface ModuleFacts {
  readonly parents: Map<Node, Node>;
  /** Identifier nodes that read a value, by name. */
  readonly references: Map<string, Node[]>;
  readonly members: Node[];
  readonly patterns: Node[];
  /** The word `holdSimulation`, as an identifier or a whole string, outside types. */
  readonly holds: Node[];
  /** Names a `var` declares, anywhere in the module. */
  readonly vars: Set<string>;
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

/** Every identifier of a binding pattern, keys and defaults too: a wider set only adds uses. */
function addNames(pattern: Node, names: Set<string>): void {
  walk(pattern, {
    enter(node) {
      if (node.type === "Identifier") names.add(node.name);
    },
  });
}

function collect(program: Program): ModuleFacts {
  const facts: ModuleFacts = {
    parents: new Map(),
    references: new Map(),
    members: [],
    patterns: [],
    holds: [],
    vars: new Set(),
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
        case "VariableDeclaration":
          if (node.kind !== "var") return;
          for (const one of node.declarations) addNames(one.id, facts.vars);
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
  /** The names renamed imports bind. One counts only where it means its import. */
  private readonly renamed = new Map<string, Api>();
  /** Names whose every value came from a guess: what they reach is a guess too. */
  private readonly unsure = new Set<string>();
  /** True while the reference read is a guess: the scan cannot decide what its name means. */
  private guessing = false;
  /** Names that hold the scene navigator. */
  private readonly navigators = new Set<string>();
  /** The `defineScene` calls numbered in their function, for `engine.debug`. */
  private readonly calls = new Map<Node, Held>();
  /** Names waiting for a pass over their references. */
  private readonly queue: string[] = [];

  constructor(
    private readonly program: Program,
    private readonly facts: ModuleFacts,
    private readonly importAt: (start: number) => ImportReference,
    /** A `defineScene` that passes on the options of its caller is marked: `pass-on.ts`. */
    private readonly marks: Marks,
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
    // A pass over a name can queue new names (an alias of an alias).
    for (let index = 0; index < this.queue.length; index += 1) {
      const name = this.queue[index];
      if (name !== undefined) this.readReferences(name);
    }
    this.readExports();
  }

  private use(feature: string, node: Node, what: string, doubt = false): void {
    this.record({ feature, at: node.start, what, doubt });
  }

  private record(one: Found): void {
    this.found.push(this.guessing ? { ...one, doubt: true, guess: true } : one);
  }

  private alias(name: string, api: Api | null): void {
    if (api === null) return;
    const added = !this.aliases.has(name);
    this.valued(name, added);
    if (added) this.aliases.set(name, api);
  }

  private navigator(name: string): void {
    this.valued(name, !this.navigators.has(name));
    this.navigators.add(name);
  }

  /**
   * Called before `name` gets a value. A name is a guess while each of its sources is one: the
   * first sure source queues it again, and that pass records its uses as sure.
   */
  private valued(name: string, added: boolean): void {
    if (!this.guessing) {
      if (this.unsure.delete(name) || added) this.queue.push(name);
      return;
    }
    if (!this.aliases.has(name) && !this.navigators.has(name)) this.unsure.add(name);
    if (added) this.queue.push(name);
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
        const { name } = spec.local;
        const api = apiOf(nameOf(spec.imported));
        if (api === null || name === api) this.alias(name, api);
        else {
          this.renamed.set(name, api);
          this.queue.push(name);
        }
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
        // With a source the local name is the imported one. Without, it is a binding of this module:
        // a renamed import is the only one its name has at the top of the module.
        const renamed = statement.source === null ? this.renamed.get(local) : undefined;
        if (statement.source === null && renamed === undefined && this.navigators.has(local)) {
          this.doubt(spec, "a scene navigator exported by its module");
          continue;
        }
        const api = statement.source === null ? (renamed ?? this.aliases.get(local)) : apiOf(local);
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
    const renamed = this.renamed.get(name);
    const nodes = this.facts.references.get(name) ?? [];
    for (const node of nodes) {
      const means = renamed === undefined ? "no" : this.importAt(node.start);
      // What another binding of the name holds is not read on the import itself. The scope index
      // does not take a `var` out of its block: with one, the name can still be that local.
      if (means !== "import" || this.facts.vars.has(name)) {
        this.guessing = this.unsure.has(name);
        if (api !== undefined) this.apiReference(api, node);
        if (this.navigators.has(name)) this.navigatorValue(node);
      }
      if (renamed !== undefined && means !== "no") {
        this.guessing = means === "doubt";
        this.apiReference(renamed, node);
      }
    }
    this.guessing = false;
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
        this.readOptions(parent);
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

  /** The options of one `defineScene`, read twice when they pass on the ones of the caller. */
  private readOptions(call: Node): void {
    const passed = this.marks ? passedOn(call, this.facts.parents) : undefined;
    const held =
      this.marks === "held" ? heldBy(call, this.facts.parents, this.calls, passed) : undefined;
    const record = (one: Found, tie?: Tie): void =>
      this.record({ ...one, ...(tie && { tie }), ...(one.doubt && held && { held }) });
    if (passed === undefined || passed.copy !== undefined) {
      for (const one of sceneOptionUses(call)) record(one);
      return;
    }
    const { binding, index, skips } = passed;
    for (const tied of [false, true]) {
      const tie = { kind: "options", binding, index, tied } as const;
      const uses = sceneOptionUses(call, 2, "defineScene", tied ? skips : undefined);
      for (const one of uses) record(one, tie);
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
 * The uses of optional features in one parsed module, in source order, one per feature and line,
 * two when a doubt of a rule alone comes before one the scan could not read. A silent use
 * (`x[name](…)`) is one more: it hides no use of its line, and none hides it. A sure use takes the
 * place of a guess and of a doubt of a rule.
 * A doubt of the scan itself (the scene navigator) that comes first stays: the sure use is dropped.
 * `rules` are the rules the modules declare, already narrowed to this module. `reachAt`, for a
 * package module, gives each use its reach: two units of a line then keep a use each.
 * `marks`: the module is of a package and a definer says where its options are. `"held"`
 * (`engine.debug`): each doubt of a `defineScene` says which function holds it too.
 */
export function scanProgram(
  program: Program,
  code: string,
  file: string,
  rules: readonly DeclaredRule[] = [],
  reachAt?: ReachAt,
  definers?: ModuleDefiners,
  marks: Marks = false,
): FeatureUse[] {
  const importAt = importReferences(program);
  const facts = collect(program);
  const scan = new Scan(program, facts, importAt, marks);
  scan.run();
  // The `place` rules share one feature: the calls read by name are read once.
  const place = rules.find((rule) => rule.place === true);
  const declared = declaredUses(program, rules, importAt, methodSites(facts, rules));
  const ruled = new Set<Found>(declared);
  const found = [
    ...scan.found,
    ...(definers === undefined ? [] : definerUses(program, definers, facts, importAt)),
    ...declared,
    ...(place === undefined ? [] : placeUses(program, facts, place.feature)),
  ];
  const uses = new Map<string, FeatureUse & { readonly guess: boolean }>();
  for (const one of found.sort((a, b) => a.at - b.at)) {
    const { feature, at, what, doubt, guess, quiet, silent, tie, held, via } = one;
    const line = lineColumn(code, at).line;
    const place = reachAt?.(at);
    // A marked use never stands for one of another mark, or with none.
    const mark =
      (tie ? `:${tie.binding}:${tie.index}:${tie.tied}` : "") +
      (held ? `:${held.binding}:${held.nth}` : "") +
      (via ? `:${via.definer.from}:${via.definer.call}:${via.passes}` : "");
    const own = `${feature}:${line}:${place?.unit ?? ""}${mark}`;
    const hushed = uses.get(`${own}:silent`);
    // Beside a doubt of a rule alone, one the scan could not read is kept too: only it has a note.
    const beside = (uses.get(own) ?? hushed)?.quiet === true && doubt && quiet !== true;
    const key = silent ? `${own}:silent` : beside ? `${own}:unread` : own;
    const kept = uses.get(key);
    // The first use of a key stays, but a replaceable one gives way to a sure one.
    if (kept !== undefined && (!kept.guess || doubt)) continue;
    const rest = {
      ...(quiet && { quiet }),
      ...(silent && { silent }),
      ...(place && { reach: place.reach }),
      ...(tie && { tie }),
      ...(held && { held }),
      ...(via && { via }),
    };
    // A doubt of a rule gives way to a sure one.
    const replaceable = guess === true || (doubt && ruled.has(one));
    uses.set(key, { feature, what, file, line, doubt, guess: replaceable, ...rest });
  }
  return [...uses.values()].map(({ guess: _guess, ...use }) => use);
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
 * refuses fails the build (`VITE:TRANSFORM_PARSE_FAILED`). `parse` gives the tree of `code`: a
 * caller that reads the tree too passes its own, so the text is parsed once. `reachAt` reads the
 * reach of a package module on that tree: it is called for the offsets of the uses only.
 * `definers` is what the module has to do with the definers (`definersIn`). None: nothing.
 * `marks`: see `scanProgram`.
 */
export function featureUsesIn(
  code: string,
  id: string,
  rules: readonly DeclaredRule[] = [],
  owner?: string,
  own: ReadonlySet<string> = new Set(),
  parse: (path: string) => Program = (path) => parseModule(path, code).program,
  reachAt?: ReachAt,
  definers?: ModuleDefiners,
  marks: Marks = false,
): FeatureUse[] {
  if ((owner !== undefined && ENGINE_PACKAGES.has(owner)) || !isScriptModule(id)) return [];
  const active = rules.filter(
    (rule) => ruleMayMatch(code, rule.rule) || (rule.place === true && mayPlace(code)),
  );
  if (!mayUseFeatures(code) && active.length === 0 && definers === undefined) return [];
  const path = pathWithoutQuery(id);
  const uses = scanProgram(parse(id), code, path, active, reachAt, definers, marks);
  return own.size === 0 ? uses : uses.filter((use) => !own.has(use.feature));
}
