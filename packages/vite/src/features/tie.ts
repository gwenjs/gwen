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

/** The way from an exported name to the binding it is. */
interface Chain {
  /** The module and the binding. */
  readonly binding: string;
  /** The exported names on the way, each with its module. */
  readonly names: readonly (readonly [id: string, name: string])[];
  readonly takes: readonly Take[];
}

const key = (id: string, name: string): string => `${id}\0${name}`;

function follow(
  modules: Modules,
  id: string | undefined,
  name: string,
  seen: Set<string>,
): Chain | undefined {
  if (id === undefined || seen.has(key(id, name))) return undefined;
  seen.add(key(id, name));
  const module = modules.get(id);
  if (module?.exports === undefined) return undefined;
  const { takes, stars } = module.takes;
  const through = (source: string, asked: string, take?: Take): Chain | undefined => {
    const next = follow(modules, module.targets.get(source), asked, new Set(seen));
    return (
      next && {
        binding: next.binding,
        names: [...next.names, [id, name]],
        takes: take ? [...next.takes, take] : next.takes,
      }
    );
  };
  const to = module.exports.names.get(name);
  if (to !== undefined) {
    const take = takes.find((one) => (typeof to === "number" ? one.at === to : one.local === to));
    if (take) return take.name === null ? undefined : through(take.source, take.name, take);
    if (typeof to === "number") return undefined;
    return { binding: key(id, to), names: [[id, name]], takes: [] };
  }
  if (name === "default") return undefined;
  const found = stars.flatMap((source) => through(source, name) ?? []);
  const [first] = found;
  if (first === undefined || found.some((one) => one.binding !== first.binding)) return undefined;
  return {
    binding: first.binding,
    names: found.flatMap((one) => one.names),
    takes: found.flatMap((one) => one.takes),
  };
}

/** Every name the module `id` exports, by its stars too. */
function exportedBy(modules: Modules, id: string | undefined, seen = new Set<string>()): string[] {
  const module = id === undefined || seen.has(id) ? undefined : modules.get(id);
  if (id === undefined || module === undefined) return [];
  seen.add(id);
  const passed = module.takes.stars.flatMap((source) =>
    exportedBy(modules, module.targets.get(source), seen).filter((name) => name !== "default"),
  );
  return [...(module.exports?.names.keys() ?? []), ...passed];
}

/** True when every use of the binding of `chain` is the calls the definers read. */
function isTied(
  modules: Modules,
  entries: ReadonlySet<string>,
  definers: readonly SceneDefiner[],
  { binding, names, takes }: Chain,
): boolean {
  const own = new Set(names.map(([id, name]) => key(id, name)));
  const links = new Set(takes);
  const is = (id: string | undefined, name: string): boolean =>
    follow(modules, id, name, new Set())?.binding === binding;
  /** True when `id` gives the function by a name that is not on the way to the definer. */
  const strays = (id: string): boolean =>
    exportedBy(modules, id).some((name) => !own.has(key(id, name)) && is(id, name));

  // The modules that give it to the definer: no other name of it, and no other read of it.
  for (const [id, name] of names) {
    const exports = modules.get(id)?.exports;
    // An entry on the way is imported from outside, where nothing is read.
    if (exports?.used === undefined || entries.has(id) || strays(id)) return false;
    const local = exports.names.get(name);
    if (typeof local === "string" && exports.used.has(local)) return false;
  }
  if ([...entries].some(strays)) return false;
  for (const { takes: taken, targets, exports } of modules.values()) {
    const exported = new Set(exports?.names.values());
    for (const take of taken.takes) {
      if (links.has(take)) continue;
      const target = targets.get(take.source);
      const asked = take.name === null ? exportedBy(modules, target) : [take.name];
      const hits = asked.filter((name) => is(target, name));
      if (hits.length === 0) continue;
      // An import a definer reads the calls of, that does not leave its module. No `eval` there:
      // it can call the function unread.
      const read =
        exports?.used !== undefined &&
        take.local !== undefined &&
        !exported.has(take.local) &&
        hits.every((name) => definers.some((one) => one.from === take.source && one.call === name));
      if (!read) return false;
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
  const chains = [...files].flatMap(([definer, file]) => {
    const chain = follow(modules, file, definer.call, new Set());
    return chain ? [{ definer, chain }] : [];
  });
  /** By tied binding, the place of the parameter its definer reads. */
  const tied = new Map<string, number>();
  for (const { definer, chain } of chains) {
    // Two definers of one function: the doubt stays.
    if (chains.some((one) => one.chain !== chain && one.chain.binding === chain.binding)) continue;
    if (isTied(modules, entries, definers, chain)) tied.set(chain.binding, definer.optionsAt);
  }
  return (id, { tie }) =>
    tie === undefined || (tied.get(key(id, tie.binding)) === tie.index) === tie.tied;
}
