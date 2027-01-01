/**
 * At the end of the scan: is a function that passes its options to `defineScene` the one a definer
 * names, with no use the scan did not read? Found through the links between modules, never by name.
 * Then the calls of the definer say what is used, and the uses of that `defineScene` are dropped.
 * In any doubt the function is not tied, and everything counts.
 */
import type { Node, Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { createScopeIndex } from "../pipeline/scope-index.js";
import type { LinkedModule } from "./asks.js";
import type { DefinerFiles, SceneDefiner } from "./definer.js";
import { looseDeclarations } from "./import-references.js";
import type { FeatureUse } from "./names.js";
import { isNameOnly, namesOf, specName } from "./reach.js";
import { calledName, unwrapped } from "./scene-options.js";
import type { Take } from "./takes.js";

/** What one module exports by name, for a build with definers. */
export interface Exports {
  /** Exported name to a binding of the module, or to the offset of the take that gives it. */
  readonly names: ReadonlyMap<string, string | number>;
  /** The bindings read outside the exports. `undefined`: not told, by an `eval` or an unread module. */
  readonly used: ReadonlySet<string> | undefined;
}

/** The names a declaration declares. */
function declaredNames(node: Node): string[] {
  if (node.type === "VariableDeclaration") return node.declarations.flatMap((d) => namesOf(d.id));
  const named = node.type === "FunctionDeclaration" || node.type === "ClassDeclaration";
  return named ? [node.id?.name ?? "default"] : namesOf(node);
}

function exportedNames(program: Program): Map<string, string | number> {
  const names = new Map<string, string | number>();
  for (const statement of program.body) {
    if (statement.type === "ExportNamedDeclaration") {
      const own = statement.declaration ? declaredNames(statement.declaration) : [];
      for (const name of own) names.set(name, name);
      for (const spec of statement.specifiers) {
        const from = statement.source === null ? specName(spec.local) : spec.start;
        names.set(specName(spec.exported), from);
      }
    } else if (statement.type === "ExportDefaultDeclaration") {
      const value = statement.declaration;
      const own = value.type === "Identifier" ? value.name : (declaredNames(value)[0] ?? "default");
      names.set("default", own);
    } else if (statement.type === "ExportAllDeclaration" && statement.exported !== null) {
      names.set(specName(statement.exported), statement.start);
    }
  }
  return names;
}

function usedOf(program: Program): ReadonlySet<string> | undefined {
  const scope = createScopeIndex(program);
  const loose = looseDeclarations(program);
  const used = new Set<string>();
  const declarations = new Set<Node>();
  let evaluated = false;
  walk(program, {
    enter(node, parent) {
      const exported =
        node.type === "ExportSpecifier" ||
        node.type === "ImportDeclaration" ||
        (node.type === "ExportDefaultDeclaration" && node.declaration.type === "Identifier");
      if (exported) this.skip();
      if ("id" in node && node.id) declarations.add(node.id);
      evaluated ||= node.type === "CallExpression" && calledName(unwrapped(node.callee)) === "eval";
      if (node.type !== "Identifier" || parent === null) return;
      if (declarations.has(node) || isNameOnly(node, parent)) return;
      const binding = scope.declarationAt(node.start);
      // Another binding of the name, inside a statement. Where the index cannot say, it counts.
      if (binding && binding.scope !== "") {
        if (binding.type === "FunctionParam" || !loose.has(binding.start)) return;
      }
      used.add(node.name);
    },
  });
  return evaluated ? undefined : used;
}

/** `read`: the scan reads the calls of the definers in this module. */
export function exportsOf(program: Program, read: boolean): Exports {
  return { names: exportedNames(program), used: read ? usedOf(program) : undefined };
}

type Modules = ReadonlyMap<string, LinkedModule>;

/** A module and a name it exports, or with a leading `\0` a binding it declares. */
type Named = readonly [id: string, name: string];

const key = (id: string, name: string): string => `${id}\0${name}`;

/** `from` and all that `next` leads to, each once: a cycle ends. */
function reached(from: Named, next: (one: Named) => readonly Named[]): readonly Named[] {
  const found = new Map([[key(...from), from]]);
  for (const one of found.values()) for (const to of next(one)) found.set(key(...to), to);
  return [...found.values()];
}

/** The modules `export *` passes on. */
const starsOf = ({ takes, targets }: LinkedModule): string[] =>
  takes.stars.flatMap((star) => targets.get(star) ?? []);

const add = <T>(map: Map<string, T[]>, at: string, one: T) =>
  map.get(at)?.push(one) ?? map.set(at, [one]);

/** The links between the names, both ways, read once. */
function linksOf(modules: Modules) {
  /** By exported name, what it is an own export or a take of, and that take. */
  const froms = new Map<string, { from: Named[]; take: Take | undefined }>();
  const backs = new Map<string, Named[]>();
  const starred = new Map<string, string[]>();
  for (const [id, module] of modules) {
    if (module.exports === undefined) continue;
    const taken = new Map<string | number, Take>();
    for (const one of module.takes.takes) taken.set(one.at, one).set(one.local ?? one.at, one);
    for (const [name, to] of module.exports.names) {
      const take = taken.get(to);
      const source = take ? module.targets.get(take.source) : id;
      const asked = take ? take.name : typeof to === "string" ? `\0${to}` : null;
      if (source === undefined || asked === null) continue;
      froms.set(key(id, name), { from: [[source, asked]], take });
      add<Named>(backs, key(source, asked), [id, name]);
    }
    for (const target of starsOf(module)) add(starred, target, id);
  }
  /** One step to the binding. By `export *`, one for each star: they may not agree. */
  const down = ([id, name]: Named): readonly Named[] => {
    const module = modules.get(id);
    if (name.startsWith("\0") || module?.exports === undefined) return [];
    if (module.exports.names.has(name)) return froms.get(key(id, name))?.from ?? [];
    return name === "default" ? [] : starsOf(module).map((target) => [target, name]);
  };
  /** One step from the binding. */
  const up = ([id, name]: Named): readonly Named[] => {
    const named = backs.get(key(id, name)) ?? [];
    if (name === "default" || name.startsWith("\0")) return named;
    const passed = starred.get(id)?.filter((by) => !modules.get(by)?.exports?.names.has(name));
    return [...named, ...(passed ?? []).map((by): Named => [by, name])];
  };
  return { froms, down, up };
}

/** True when every use of the binding `end` is the calls the definers read. */
function isTied(
  modules: Modules,
  entries: ReadonlySet<string>,
  definers: readonly SceneDefiner[],
  { froms, up }: ReturnType<typeof linksOf>,
  way: readonly Named[],
  end: Named,
): boolean {
  /** By module, the names that give the function. An ambiguous one is among them: a doubt. */
  const given = new Map<string, Set<string>>();
  for (const [id, name] of reached(end, up)) {
    if (!name.startsWith("\0")) given.set(id, (given.get(id) ?? new Set()).add(name));
  }
  /** The names on the way from the definer to the function. */
  const names = way.filter(([id, name]) => given.get(id)?.has(name));
  const own = new Set(names.map((one) => key(...one)));
  const links = new Set(names.map((one) => froms.get(key(...one))?.take));
  const strays = (id: string) => [...(given.get(id) ?? [])].some((n) => !own.has(key(id, n)));
  if ([...entries, ...new Set(names.map(([id]) => id))].some(strays)) return false;
  for (const [id, name] of names) {
    const exports = modules.get(id)?.exports;
    // An entry on the way is imported from outside, where nothing is read.
    if (exports?.used === undefined || entries.has(id)) return false;
    const local = exports.names.get(name);
    if (typeof local === "string" && exports.used.has(local)) return false;
  }
  for (const { takes, targets, exports } of modules.values()) {
    const exported = new Set(exports?.names.values());
    for (const take of takes.takes) {
      const set = links.has(take) ? undefined : given.get(targets.get(take.source) ?? "");
      if (set === undefined) continue;
      // An import a definer reads the calls of, that does not leave its module. No `eval` there:
      // it can call the function unread.
      const read = exports?.used && take.local !== undefined && !exported.has(take.local);
      for (const name of take.name === null ? set : set.has(take.name) ? [take.name] : []) {
        if (!read || !definers.some((d) => d.from === take.source && d.call === name)) return false;
      }
    }
  }
  return true;
}

/**
 * Whether a use of the module `id` counts. `entries`: the modules the outside can import.
 * `files`: the file of the `from` of each definer.
 */
export function tieOf(
  modules: Modules,
  entries: ReadonlySet<string>,
  files: DefinerFiles,
): (id: string, use: FeatureUse) => boolean {
  const definers = [...files.keys()];
  const links = linksOf(modules);
  const chains = [...files].flatMap(([definer, file]) => {
    const way = reached([file, definer.call], links.down);
    const [end, other] = way.filter(([, name]) => name.startsWith("\0"));
    // Two bindings: the name is ambiguous.
    return end && !other ? [{ definer, way, end, binding: key(...end) }] : [];
  });
  /** By tied binding, the place of the parameter its definer reads. */
  const tied = new Map<string, number>();
  for (const { definer, way, end, binding } of chains) {
    // Two definers of one function: the doubt stays.
    if (chains.some((one) => one.way !== way && one.binding === binding)) continue;
    if (isTied(modules, entries, definers, links, way, end)) {
      tied.set(key(end[0], end[1].slice(1)), definer.optionsAt);
    }
  }
  return (id, { tie }) =>
    tie === undefined || (tied.get(key(id, tie.binding)) === tie.index) === tie.tied;
}
