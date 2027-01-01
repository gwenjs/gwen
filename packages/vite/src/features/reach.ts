/**
 * Which uses of an installed package the game reaches. In such a module a use belongs to the
 * top-level statement, declarator or specifier that holds it, and counts when that one is live: it
 * runs when the module loads, a live one refers to it (read by scope), or one of its exports is
 * asked. An import specifier counts when its binding is led to. In a doubt the use counts.
 */
import type { Node, Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { createScopeIndex } from "../pipeline/scope-index.js";
import { looseDeclarations } from "./import-references.js";

/** When one use of a package module counts. */
export interface Reach {
  /** The names the module exports itself. */
  readonly exports: ReadonlySet<string>;
  /** It has an `export * from`: a name not in `exports` can come from there. */
  readonly star: boolean;
  /** `true`: always. `"any"`: when anything is asked. Else: when one of these names is. */
  readonly by: true | "any" | ReadonlySet<string>;
}

/** What the importers of one module ask of it. `whole`: nothing of it can be left out. */
export interface Asked {
  whole: boolean;
  all: boolean;
  readonly names: Set<string>;
}

/** True when a use counts, given what is asked of its module. No `reach`: it always does. */
export function reaches(reach: Reach | undefined, asked: Asked | undefined): boolean {
  if (reach === undefined || reach.by === true) return true;
  if (asked === undefined) return false;
  const { by, exports, star } = reach;
  // A name the module does not export: the scan missed something.
  const unknown = (name: string): boolean => !exports.has(name) && (!star || name === "default");
  if (asked.whole || [...asked.names].some(unknown)) return true;
  if (by === "any") return asked.all || asked.names.size > 0;
  return asked.all ? by.size > 0 : [...by].some((name) => asked.names.has(name));
}

/** A top-level statement, declarator, import or export specifier. */
interface Unit {
  readonly start: number;
  readonly end: number;
  /** It runs when the module loads. */
  readonly live: boolean;
  /** The top-level bindings it declares. */
  readonly declares: readonly string[];
  /** An export specifier or `export … from`: what must be asked for its uses. */
  readonly by?: "any" | ReadonlySet<string>;
}

interface Units {
  readonly list: Unit[];
  /** Exported name to the local binding, for the exports of this module's own bindings. */
  readonly locals: [string, string][];
  readonly exports: Set<string>;
  star: boolean;
}

function unwrap(node: Node): Node {
  return node.type === "ParenthesizedExpression" ? unwrap(node.expression) : node;
}

/** True when a PURE comment is the last thing before the call at `start`. */
function isMarkedPure(code: string, start: number): boolean {
  const before = code.slice(Math.max(0, start - 40), start).trimEnd();
  if (!before.endsWith("*/")) return false;
  const mark = before.slice(before.lastIndexOf("/*") + 2, -2).trim();
  return mark === "@__PURE__" || mark === "#__PURE__";
}

/** True when evaluating `value` does nothing: it can wait until something refers to it. */
function isInert(value: Node, code: string): boolean {
  const node = unwrap(value);
  const inert = (child: Node): boolean => isInert(child, code);
  switch (node.type) {
    case "Literal":
    case "Identifier":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return true;
    case "TemplateLiteral":
      return node.expressions.length === 0;
    case "ArrayExpression":
      return node.elements.every((element) => element === null || inert(element));
    case "ObjectExpression":
      return node.properties.every(
        (one) => one.type === "Property" && !one.computed && inert(one.value),
      );
    case "CallExpression": {
      let callee = unwrap(node.callee);
      while (callee.type === "MemberExpression" && !callee.computed) callee = unwrap(callee.object);
      // A call in the callee runs: the comment marks the outer one only.
      if (callee.type === "CallExpression" || !isMarkedPure(code, node.start)) return false;
      return inert(callee) && node.arguments.every(inert);
    }
    default:
      return false;
  }
}

/** True when nothing of the class is evaluated as it is declared. */
function isQuietClass(node: Node): boolean {
  if (node.type !== "ClassDeclaration" || node.decorators?.length) return false;
  if (node.superClass && node.superClass.type !== "Identifier") return false;
  return node.body.body.every(
    (member) =>
      member.type !== "StaticBlock" &&
      (member.type === "TSIndexSignature" ||
        (!member.static && !member.computed && !member.decorators?.length)),
  );
}

/** The names a binding pattern declares: not its keys, nor what its defaults read. */
export function namesOf(pattern: Node): string[] {
  switch (pattern.type) {
    case "Identifier":
      return [pattern.name];
    case "ObjectPattern":
      return pattern.properties.flatMap((one) =>
        namesOf(one.type === "Property" ? one.value : one),
      );
    case "ArrayPattern":
      return pattern.elements.flatMap((one) => (one === null ? [] : namesOf(one)));
    case "RestElement":
      return namesOf(pattern.argument);
    case "AssignmentPattern":
      return namesOf(pattern.left);
    default:
      return [];
  }
}

/** The name of an import or export specifier: an identifier or a string. */
export function specName(node: { readonly name?: string; readonly value?: unknown }): string {
  if (typeof node.name === "string") return node.name;
  return typeof node.value === "string" ? node.value : "";
}

/** The units of one declaration or plain statement. */
function declared(node: Node, code: string): Unit[] {
  const { start, end } = node;
  if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") {
    const live = node.type === "ClassDeclaration" && !isQuietClass(node);
    return [{ start, end, live, declares: [node.id?.name ?? "default"] }];
  }
  if (node.type !== "VariableDeclaration") return [{ start, end, live: true, declares: [] }];
  return node.declarations.map((one) => ({
    start: one.start,
    end: one.end,
    live: one.id.type !== "Identifier" || (one.init !== null && !isInert(one.init, code)),
    declares: namesOf(one.id),
  }));
}

/** `undefined`: the module is CommonJS. */
function unitsOf(program: Program, code: string): Units | undefined {
  const units: Units = { list: [], locals: [], exports: new Set(), star: false };
  const exported = (name: string, local: string): void => {
    units.exports.add(name);
    units.locals.push([name, local]);
  };
  let esm = false;
  for (const statement of program.body) {
    const { start, end, type } = statement;
    if (type === "TSExportAssignment" || type === "TSImportEqualsDeclaration") return undefined;
    esm ||= type.startsWith("Import") || type.startsWith("Export");
    if (type === "ImportDeclaration") {
      for (const spec of statement.specifiers) {
        const declares = [spec.local.name];
        units.list.push({ start: spec.start, end: spec.end, live: false, declares });
      }
    } else if (type === "ExportAllDeclaration") {
      let by: Unit["by"] = "any";
      if (statement.exported === null) units.star = true;
      else {
        // `export * as ns from`: one export, `ns`.
        const name = specName(statement.exported);
        units.exports.add(name);
        by = new Set([name]);
      }
      units.list.push({ start, end, live: false, declares: [], by });
    } else if (type === "ExportNamedDeclaration") {
      if (statement.declaration !== null) {
        const found = declared(statement.declaration, code);
        for (const unit of found) for (const name of unit.declares) exported(name, name);
        units.list.push(...found);
      }
      for (const spec of statement.specifiers) {
        const name = specName(spec.exported);
        if (statement.source === null) exported(name, specName(spec.local));
        else units.exports.add(name);
        const by = new Set([name]);
        units.list.push({ start: spec.start, end: spec.end, live: false, declares: [], by });
      }
    } else if (type === "ExportDefaultDeclaration") {
      const value = statement.declaration;
      exported("default", "default");
      if (value.type === "FunctionDeclaration" || value.type === "ClassDeclaration") {
        for (const unit of declared(value, code)) {
          units.list.push({ ...unit, declares: [...unit.declares, "default"] });
        }
      } else units.list.push({ start, end, live: true, declares: ["default"] });
    } else units.list.push(...declared(statement, code));
  }
  return esm ? units : undefined;
}

/** The unit that holds the offset. The units are in source order and do not overlap. */
function unitAt(list: readonly Unit[], at: number): Unit | undefined {
  let low = 0;
  let high = list.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const unit = list[middle];
    if (unit === undefined) return undefined;
    if (at < unit.start) high = middle - 1;
    else if (at >= unit.end) low = middle + 1;
    else return unit;
  }
  return undefined;
}

/** A name that is not a read of a binding: a member, a key or a label. */
export function isNameOnly(node: Node, parent: Node): boolean {
  if (parent.type === "MemberExpression") return parent.property === node && !parent.computed;
  if (parent.type === "Property") {
    return parent.key === node && !parent.computed && !parent.shorthand;
  }
  if (
    parent.type === "MethodDefinition" ||
    parent.type === "PropertyDefinition" ||
    parent.type === "AccessorProperty"
  ) {
    return parent.key === node && !parent.computed;
  }
  return "label" in parent && parent.label === node;
}

/**
 * By top-level binding, the units that refer to it. `undefined`: the module cannot be read this
 * way, for a direct `eval`, the `module` or `exports` of CommonJS, or JSX.
 */
function referrersOf(program: Program, list: readonly Unit[]): Map<string, Unit[]> | undefined {
  const referrers = new Map<string, Unit[]>();
  for (const unit of list) for (const name of unit.declares) referrers.set(name, []);
  const scope = createScopeIndex(program);
  const loose = looseDeclarations(program);
  let unread = false;
  walk(program, {
    enter(node, parent) {
      if (node.type === "ExportSpecifier" || node.type === "ImportDeclaration") this.skip();
      if (node.type === "JSXElement" || node.type === "JSXFragment") unread = true;
      if (node.type === "CallExpression") {
        const callee = unwrap(node.callee);
        if (callee.type === "Identifier" && callee.name === "eval") unread = true;
      }
      if (node.type !== "Identifier" || parent === null || isNameOnly(node, parent)) return;
      const binding = scope.declarationAt(node.start);
      if (!binding && (node.name === "module" || node.name === "exports")) unread = true;
      // Another binding of the name, inside a statement. Where the index cannot say, it counts.
      if (binding && binding.scope !== "") {
        if (binding.type === "FunctionParam" || !loose.has(binding.start)) return;
      }
      const unit = unitAt(list, node.start);
      if (unit !== undefined) referrers.get(node.name)?.push(unit);
    },
  });
  return unread ? undefined : referrers;
}

/** What makes the uses of `first` count: the units that lead to it, then their exports. */
function byOf(
  first: Unit,
  units: Units,
  referrers: ReadonlyMap<string, readonly Unit[]>,
): Reach["by"] {
  if (first.by !== undefined) return first.by;
  const seen = new Set([first]);
  const names = new Set<string>();
  // A set read as it grows.
  for (const unit of seen) {
    if (unit.live) return true;
    for (const local of unit.declares) {
      for (const [name, bound] of units.locals) if (bound === local) names.add(name);
      for (const referrer of referrers.get(local) ?? []) seen.add(referrer);
    }
  }
  return names;
}

/** Where a use at an offset sits, and when it counts. */
export type ReachAt = (at: number) => { readonly unit: number; readonly reach: Reach } | undefined;

/** One package module, read: the reach at an offset, its own exports, and its `export * from`. */
export type ModuleReach = ReachAt & {
  readonly exports: ReadonlySet<string>;
  readonly star: boolean;
};

/** Reads one package module. `undefined`: in a doubt, the whole module counts. */
export function reachOf(program: Program, code: string): ModuleReach | undefined {
  const units = unitsOf(program, code);
  if (units === undefined) return undefined;
  const referrers = referrersOf(program, units.list);
  if (referrers === undefined) return undefined;
  const { exports, star } = units;
  const reachAt: ReachAt = (at) => {
    const unit = unitAt(units.list, at);
    if (unit === undefined) return undefined;
    return { unit: unit.start, reach: { exports, star, by: byOf(unit, units, referrers) } };
  };
  return Object.assign(reachAt, { exports, star });
}
