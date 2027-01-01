/**
 * The rules a module declares (`uses` of a feature declaration), read on the syntax tree.
 * The plugin knows no module feature: this file only runs the three rule kinds.
 *
 * An `import` or `call` rule is tied to one export of one package. The scan finds the local
 * names of that export (import, alias, namespace member, a bare auto-imported name) and reads
 * only those: the same word on another function or in a plain object is not a use.
 * A `service` rule reads a service key: listed in an array, or given to a function that reads one.
 * A `method` rule follows no export: `method-rule.ts` finds its sites, the option is read here.
 * It also runs the engine rules of a `defineActor` with no prefab (`no-prefab.ts`) and of the
 * place of a `placeActor` call (`place-3d.ts`).
 */
import type { CallExpression, Node, Program } from "oxc-parser";
import type { GwenFeatureRule } from "@gwenjs/schema";
import { walk } from "../oxc/index.js";
import { argumentRead, argumentWritten } from "./argument-value.js";
import { constantNumber } from "./constant-number.js";
import { importReferences, type ImportReference } from "./import-references.js";
import type { MethodSite } from "./method-rule.js";
import { isMethodRule, type DeclaredRule, type MethodRule } from "./names.js";
import { prefabReader, type PrefabRead } from "./no-prefab.js";
import { PLACE_UNREAD, placeRead } from "./place-3d.js";
import { calledName, literalKey, unwrapped, type Found } from "./scene-options.js";

type ServiceRule = Extract<GwenFeatureRule, { readonly service: string }>;
/** A rule that follows one export of one package. */
type ExportRule = DeclaredRule & {
  readonly rule: Exclude<GwenFeatureRule, ServiceRule | MethodRule["rule"]>;
};
type KeyRule = DeclaredRule & { readonly rule: ServiceRule };

/** The functions that give a service from its key, each with the index of the key argument. */
const KEY_CALLS: ReadonlyMap<string, number> = new Map([
  ["inject", 0],
  ["tryInject", 0],
  ["useService", 0],
  ["watchService", 0],
  ["optionalService", 1],
]);

function followsExport(rule: DeclaredRule): rule is ExportRule {
  return !isMethodRule(rule) && !("service" in rule.rule);
}

function readsService(rule: DeclaredRule): rule is KeyRule {
  return "service" in rule.rule;
}

/** The export a rule follows. */
function exportOf(rule: ExportRule["rule"]): string {
  return "import" in rule ? rule.import : rule.call;
}

/**
 * True when the text of a module can match the rule: it names the package or the export. For a
 * `service` rule it names the service, or a function whose key can be one the scan cannot read.
 * For a `method` rule it names the method, or calls a computed member.
 */
export function ruleMayMatch(code: string, rule: DeclaredRule["rule"]): boolean {
  if (rule.method !== undefined) return code.includes(rule.method) || mayCallComputed(code);
  if ("service" in rule) {
    return code.includes(rule.service) || [...KEY_CALLS.keys()].some((name) => code.includes(name));
  }
  return code.includes(exportOf(rule)) || code.includes(rule.from);
}

/**
 * True when the text holds a `]` then `(`, past `)`, `?.` and white space: maybe `x[name](…)`.
 * A comment there can stand before the `(`: the parse decides.
 */
function mayCallComputed(code: string): boolean {
  for (let at = code.indexOf("]"); at !== -1; at = code.indexOf("]", at + 1)) {
    let next = at + 1;
    while (next < code.length) {
      const char = code.charAt(next);
      if (char !== ")" && char !== "?" && char !== "." && char.trim() !== "") break;
      next += 1;
    }
    if (code.startsWith("(", next) || code.startsWith("/*", next)) return true;
    if (code.startsWith("//", next)) return true;
  }
  return false;
}

/** An engine rule that reads the call of an `import` rule. */
function isEngineCall({ noPrefab, place }: DeclaredRule): boolean {
  return noPrefab === true || place === true;
}

/** An engine call rule names one module id: `#gwen` is not `#gwen/scene`. */
function matches(source: string, declared: ExportRule): boolean {
  const { from } = declared.rule;
  return source === from || (!isEngineCall(declared) && source.startsWith(`${from}/`));
}

/** An `import` rule counts every reference. A `call` rule and an engine call rule read the call. */
function readsCall(declared: DeclaredRule): boolean {
  return "call" in declared.rule || isEngineCall(declared);
}

function whatOf(rule: DeclaredRule): string {
  if (rule.rule.what !== undefined) return `${rule.rule.what} (${rule.module})`;
  if ("service" in rule.rule) return `the "${rule.rule.service}" service`;
  if ("import" in rule.rule) return `\`${rule.rule.import}\` of ${rule.rule.from}`;
  if (!("option" in rule.rule)) {
    return `\`${argumentWritten(rule.rule)}\` of ${rule.rule.from}`;
  }
  const value = rule.rule.value === undefined ? "" : `: ${JSON.stringify(rule.rule.value)}`;
  if (isMethodRule(rule))
    return `\`${rule.rule.option}${value}\` on a \`${rule.rule.method}()\` call`;
  return `\`${rule.rule.option}${value}\` on \`${rule.rule.call}()\` of ${rule.rule.from}`;
}

function nameOf(node: { readonly name?: string; readonly value?: unknown }): string {
  if (typeof node.name === "string") return node.name;
  return typeof node.value === "string" ? node.value : "";
}

/** The static name of an object key, or null when it is computed from a value. */
function keyOf(property: Node): string | null {
  if (property.type !== "Property") return null;
  const key = property.key;
  if (!property.computed && key.type === "Identifier") return key.name;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  return null;
}

/** An identifier that names a declaration or a label, is called or is exported: not a lost value. */
function keepsName(node: Node, parent: Node | null): boolean {
  if (parent === null || parent.type === "ExportSpecifier") return true;
  if (parent.type === "CallExpression") return parent.callee === node;
  if ("label" in parent && parent.label === node) return true;
  return "id" in parent && parent.id === node;
}

/** The operators of arithmetic: their result is a primitive, whatever their operands. */
const ARITHMETIC: ReadonlySet<string> = new Set(["-", "+", "*", "/"]);

/**
 * Literals, functions and arithmetic hold no option. Anything else can: a variable, a call, a
 * member.
 */
function holdsNoOption(node: Node): boolean {
  const value = unwrapped(node);
  if (value.type === "UnaryExpression" || value.type === "BinaryExpression") {
    return ARITHMETIC.has(value.operator);
  }
  return (
    value.type === "Literal" ||
    value.type === "TemplateLiteral" ||
    value.type === "ArrowFunctionExpression" ||
    value.type === "FunctionExpression" ||
    (value.type === "Identifier" && value.name === "undefined")
  );
}

class Declared {
  readonly found: Found[] = [];
  /** Local name to the rules that follow it. */
  private readonly locals = new Map<string, DeclaredRule[]>();
  /** Local namespace name to its import source. */
  private readonly namespaces = new Map<string, string>();
  /** Local names imported from a package no rule follows: not ours, even with the same word. */
  private readonly foreign = new Set<string>();
  /**
   * The name an import gives a key function, to the name of the function. A minifier reuses such
   * a letter for params, locals and members: it counts only where it refers to the import.
   */
  private readonly aliases = new Map<string, string>();

  private readonly exports: readonly ExportRule[];
  private readonly services: readonly KeyRule[];
  private readonly methods: readonly MethodRule[];
  /** True while the call read is `x[name](…)`: its uses say so. */
  private unread = false;

  constructor(
    rules: readonly DeclaredRule[],
    private readonly prefabOf: (call: CallExpression) => PrefabRead,
    private readonly importAt: (start: number) => ImportReference,
  ) {
    this.exports = rules.filter(followsExport);
    this.services = rules.filter(readsService);
    this.methods = rules.filter(isMethodRule);
  }

  /** `doubt`: the scan could not read something. A rule can be a doubt by itself. */
  private add(rule: DeclaredRule, node: Node, doubt: boolean, how = ""): void {
    const byRule = "doubt" in rule.rule && rule.rule.doubt === true;
    this.push(rule, node, how, doubt || byRule, byRule && !doubt);
  }

  /** A `service` rule matched by its written key: a doubt by itself, on code the scan read. */
  private written(rule: KeyRule, node: Node): void {
    this.push(rule, node, "", true, true);
  }

  private push(rule: DeclaredRule, node: Node, how: string, doubt: boolean, quiet: boolean): void {
    const why = this.unread ? "a call of a name the scan cannot read" : how;
    const what = why === "" ? whatOf(rule) : `${whatOf(rule)}: ${why}`;
    const found = { feature: rule.feature, at: node.start, what, doubt };
    // A `method` rule does not prove its receiver: a quiet doubt, which a sure use replaces. Of
    // `x[name](…)`, no warning speaks either: its author has nothing to write.
    if (!isMethodRule(rule)) this.found.push(quiet ? { ...found, quiet } : found);
    else {
      const silent = this.unread ? ({ silent: true } as const) : {};
      this.found.push({ ...found, ...silent, doubt: true, quiet: true, guess: true });
    }
  }

  /** One site of the `method` rules: the option of a call, or the method taken from its object. */
  readSite({ node, method, call }: MethodSite): void {
    this.unread = method === null;
    for (const rule of this.methods) {
      if (method !== null && rule.rule.method !== method) continue;
      if (call === undefined) this.add(rule, node, true, "the method is used as a value");
      else this.readArguments(rule, call);
    }
    this.unread = false;
  }

  private follow(local: string, rule: DeclaredRule): void {
    this.locals.set(local, [...(this.locals.get(local) ?? []), rule]);
  }

  private rulesOf(name: string, source: string): ExportRule[] {
    return this.exports.filter((rule) => exportOf(rule.rule) === name && matches(source, rule));
  }

  private rulesFrom(source: string): ExportRule[] {
    return this.exports.filter((rule) => matches(source, rule));
  }

  /** The export leaves the module under a name the scan does not follow. */
  private leaves(rule: DeclaredRule, node: Node, how: string): void {
    // For an `import` rule the reference is the use. Else the call is unseen.
    this.add(rule, node, readsCall(rule), readsCall(rule) ? how : "");
  }

  readModuleSyntax(program: Program): void {
    for (const statement of program.body) {
      if (statement.type === "ImportDeclaration") {
        if (statement.importKind === "type") continue;
        const source = statement.source.value;
        for (const spec of statement.specifiers) {
          if (spec.type === "ImportNamespaceSpecifier") {
            if (this.rulesFrom(source).length > 0) this.namespaces.set(spec.local.name, source);
          } else if (spec.type === "ImportSpecifier" && spec.importKind !== "type") {
            const imported = nameOf(spec.imported);
            if (KEY_CALLS.has(imported)) this.aliases.set(spec.local.name, imported);
            const rules = this.rulesOf(nameOf(spec.imported), source);
            if (rules.length === 0) this.foreign.add(spec.local.name);
            for (const rule of rules) {
              this.follow(spec.local.name, rule);
              if (!readsCall(rule)) this.add(rule, spec, false);
            }
          } else {
            this.foreign.add(spec.local.name);
          }
        }
      } else if (statement.type === "ExportAllDeclaration") {
        for (const rule of this.rulesFrom(statement.source.value)) {
          this.add(rule, statement, true, "the package is re-exported");
        }
      } else if (statement.type === "ExportNamedDeclaration" && statement.source !== null) {
        if (statement.exportKind === "type") continue;
        for (const spec of statement.specifiers) {
          for (const rule of this.rulesOf(nameOf(spec.local), statement.source.value)) {
            this.leaves(rule, spec, "the function is re-exported");
          }
        }
      }
    }
    // A name no import binds can be an auto-import of the package.
    for (const rule of this.exports) {
      const name = exportOf(rule.rule);
      if (!this.locals.has(name) && !this.foreign.has(name)) this.follow(name, rule);
    }
  }

  /** The key function an identifier refers to: its own name, or the one an import renamed. */
  private keyNameOf(node: Node & { readonly name: string }): string {
    const imported = this.aliases.get(node.name);
    if (imported === undefined) return node.name;
    return this.importAt(node.start) === "no" ? node.name : imported;
  }

  /** `node` is a read of the export `rule` follows. `parent` is the node that holds it. */
  private reference(rule: DeclaredRule, node: Node, parent: Node | null): void {
    if (!readsCall(rule)) {
      this.add(rule, node, false);
      return;
    }
    if (parent !== null && parent.type === "CallExpression" && parent.callee === node) {
      this.readCall(rule, parent);
      return;
    }
    if (parent !== null && parent.type === "ExpressionStatement") return;
    this.add(rule, node, true, "the function is used as a value");
  }

  private readCall(rule: DeclaredRule, call: Node): void {
    if (call.type !== "CallExpression") return;
    if (rule.noPrefab === true) {
      const read = this.prefabOf(call);
      if (read === "sure") this.add(rule, call, false);
      else if (read === "doubt") this.add(rule, call, true, "no proven prefab");
      return;
    }
    if (rule.place === true) {
      const read = placeRead(call);
      if (read === "sure") this.add(rule, call, false);
      else if (read === "doubt") this.add(rule, call, true, PLACE_UNREAD);
      return;
    }
    if (!("call" in rule.rule)) return;
    if (!("option" in rule.rule)) {
      const read = argumentRead(call, rule.rule);
      if (read !== "no") this.add(rule, call, read !== "sure", read === "sure" ? "" : read);
      return;
    }
    this.readArguments(rule, call);
  }

  /** The option in the arguments of one call, of a `call` rule or a `method` rule. */
  private readArguments(rule: DeclaredRule, call: CallExpression): void {
    if (!("option" in rule.rule)) return;
    const index = rule.rule.argument;
    const spreadBefore = call.arguments.some(
      (argument, at) => argument.type === "SpreadElement" && (index === undefined || at <= index),
    );
    if (spreadBefore) {
      this.add(rule, call, true, "arguments from a spread");
      return;
    }
    const read = index === undefined ? call.arguments : call.arguments.slice(index, index + 1);
    for (const argument of read) this.readValue(rule, argument);
  }

  /** Looks for the option in an object literal: at any depth, or in its own keys (`topLevel`). */
  private readValue(rule: DeclaredRule, node: Node): void {
    if (!("option" in rule.rule) || holdsNoOption(node)) return;
    const topLevel = rule.rule.topLevel === true;
    if (node.type === "ArrayExpression") {
      // An array has no key of the argument.
      if (topLevel) return;
      for (const element of node.elements) if (element !== null) this.readValue(rule, element);
      return;
    }
    if (node.type !== "ObjectExpression") {
      this.add(rule, node, true, "options the scan cannot read");
      return;
    }
    for (const property of node.properties) {
      if (property.type === "SpreadElement") {
        this.add(rule, property, true, "options from a spread");
        continue;
      }
      const key = keyOf(property);
      if (key === null) {
        this.add(rule, property, true, "an option with a computed key");
        continue;
      }
      if (key !== rule.rule.option) {
        // At any depth, what the scan cannot read is a doubt. With `topLevel`, only the value
        // of a `__proto__` that sets the prototype is read: it gives its keys to the object.
        const prototype = key === "__proto__" && !property.computed && !property.shorthand;
        if (!topLevel || prototype) this.readValue(rule, property.value);
        continue;
      }
      const expected = rule.rule.value;
      if (expected === undefined) {
        this.add(rule, property, false);
        continue;
      }
      const written =
        property.value.type === "Literal" ? property.value.value : constantNumber(property.value);
      if (written === undefined) this.add(rule, property, true, "a value the scan cannot read");
      else if (written === expected) this.add(rule, property, false);
    }
  }

  /** A `service` rule: its key listed in an array. */
  private readList(list: Node): void {
    if (list.type !== "ArrayExpression") return;
    for (const element of list.elements) {
      if (element === null) continue;
      const key = literalKey(unwrapped(element));
      for (const rule of this.services) {
        if (key === rule.rule.service) this.written(rule, element);
      }
    }
  }

  /** A `service` rule: its key, or one the scan cannot read, given to a function that reads one. */
  private readKey(call: Node): void {
    if (call.type !== "CallExpression") return;
    const callee = unwrapped(call.callee);
    // A member is never an alias: `x.e()` is not the `e` of an import.
    const name = callee.type === "Identifier" ? this.keyNameOf(callee) : calledName(callee);
    const index = name === null ? undefined : KEY_CALLS.get(name);
    if (index === undefined) {
      // `engine[method]("key")`: the method is unread, the key is not.
      if (name === null && callee.type === "MemberExpression") {
        for (const argument of call.arguments) this.readKeyText(argument);
      }
      return;
    }
    // A spread at or before the key hides which value is the key.
    const spread = call.arguments.slice(0, index + 1).find((arg) => arg.type === "SpreadElement");
    const argument = spread ?? call.arguments[index];
    if (argument === undefined) return;
    const key = literalKey(unwrapped(argument));
    for (const rule of this.services) {
      if (key === null) this.add(rule, call, true, "a key the scan cannot read");
      else if (key === rule.rule.service) this.written(rule, call);
    }
  }

  /** A `service` rule: `node` can be its key. */
  private readKeyText(node: Node): void {
    const key = literalKey(unwrapped(node));
    for (const rule of this.services) if (key === rule.rule.service) this.add(rule, node, true);
  }

  /** A `service` rule: a function that reads a key, taken as a value: the scan loses its calls. */
  private lose(name: string, node: Node): void {
    for (const rule of this.services) this.add(rule, node, true, `\`${name}\` is used as a value`);
  }

  /**
   * `engine.inject` not called, or `{ inject: get } = engine`. True: `{ inject }`, a binding of
   * the same name, whose calls are read.
   */
  private readKeyMember(node: Node, parent: Node | null): boolean {
    if (node.type === "MemberExpression") {
      const called = parent?.type === "CallExpression" && parent.callee === node;
      const written = parent?.type === "AssignmentExpression" && parent.left === node;
      const name = calledName(node);
      if (!called && !written && name !== null && KEY_CALLS.has(name)) this.lose(name, node);
    } else if (node.type === "Property" && parent?.type === "ObjectPattern") {
      const name = keyOf(node);
      if (name === null || !KEY_CALLS.has(name)) return false;
      if (node.value.type === "Identifier" && node.value.name === name) return true;
      this.lose(name, node);
    }
    return false;
  }

  /** Reads one node. True: the walk skips its children. */
  private visit(node: Node, parent: Node | null): boolean {
    // `<T>expr` is a `TSTypeAssertion`: a type node that holds an expression.
    if (
      (node.type.startsWith("TSType") && node.type !== "TSTypeAssertion") ||
      node.type === "TSInterfaceDeclaration"
    ) {
      return true;
    }
    if (node.type === "ImportDeclaration" || node.type === "ExportNamedDeclaration") {
      return node.source !== null;
    }
    if (node.type === "ImportExpression") {
      const source = literalKey(node.source);
      if (source === null) return false;
      for (const rule of this.rulesFrom(source)) {
        this.add(rule, node, true, "the package is loaded by a dynamic import");
      }
      return false;
    }
    if (this.readKeyMember(node, parent)) return true;
    if (node.type === "MemberExpression") {
      if (node.object.type !== "Identifier") return false;
      const source = this.namespaces.get(node.object.name);
      if (source === undefined) return false;
      const name = node.computed
        ? node.property.type === "Literal"
          ? node.property.value
          : null
        : node.property.type === "Identifier"
          ? node.property.name
          : null;
      if (typeof name !== "string") {
        for (const rule of this.rulesFrom(source)) {
          this.add(rule, node, true, "a member of the package the scan cannot read");
        }
        return false;
      }
      for (const rule of this.rulesOf(name, source)) this.reference(rule, node, parent);
      return false;
    }
    if (node.type === "ArrayExpression") this.readList(node);
    if (node.type === "CallExpression") this.readKey(node);
    if (node.type !== "Identifier") return false;
    if (parent !== null) {
      if (parent.type === "MemberExpression") {
        if (parent.property === node && !parent.computed) return false;
        // The namespace object of a member access is read by the member case.
        if (parent.object === node && this.namespaces.has(node.name)) return false;
      }
      if (
        parent.type === "Property" &&
        parent.key === node &&
        !parent.computed &&
        !parent.shorthand
      )
        return false;
      if (parent.type === "VariableDeclarator" && parent.id === node) return false;
      if (parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") {
        if (parent.key === node && !parent.computed) return false;
      }
    }
    const source = this.namespaces.get(node.name);
    if (source !== undefined) {
      for (const rule of this.rulesFrom(source)) {
        this.add(rule, node, true, "the package namespace is used as a value");
      }
      return false;
    }
    // `useService` is read as a bare value too: `inject` is a method.
    if (!keepsName(node, parent) && this.keyNameOf(node) === "useService") {
      this.lose(node.name, node);
    }
    for (const rule of this.locals.get(node.name) ?? []) this.reference(rule, node, parent);
    return false;
  }

  readTree(program: Program): void {
    const visit = (node: Node, parent: Node | null): boolean => this.visit(node, parent);
    walk(program, {
      enter(node, parent) {
        if (visit(node, parent)) this.skip();
      },
    });
  }
}

/** The uses the declared rules find in one parsed module. `sites`: of the `method` rules. */
export function declaredUses(
  program: Program,
  rules: readonly DeclaredRule[],
  importAt = importReferences(program),
  sites: readonly MethodSite[] = [],
): Found[] {
  if (rules.length === 0) return [];
  const declared = new Declared(rules, prefabReader(program), importAt);
  declared.readModuleSyntax(program);
  declared.readTree(program);
  for (const site of sites) declared.readSite(site);
  return declared.found;
}
