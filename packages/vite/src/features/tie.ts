/**
 * At the end of the scan: is a function that passes its options to `defineScene` the one a definer
 * names, with no use the scan did not read? Found through the links between modules, never by name.
 * Then the calls of the definer say what is used; that `defineScene` and the takes do not count.
 * In any doubt the function is not tied, and everything counts.
 */
import type { Node, Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { createScopeIndex } from "../pipeline/scope-index.js";
import type { LinkedModule } from "./asks.js";
import type { DefinerFiles, SceneDefiner } from "./definer.js";
import { looseDeclarations } from "./import-references.js";
import type { GwenDefiner } from "../pipeline/types.js";
import type { FeatureUse, Held } from "./names.js";
import { isNameOnly, namesOf, specName } from "./reach.js";
import { calledName, unwrapped } from "./scene-options.js";
import type { Take, Takes } from "./takes.js";

/** What one module exports by name, for a build with definers. */
export interface Exports {
  /** Exported name to a binding of the module, or to the offset of the take that gives it. */
  readonly names: ReadonlyMap<string, string | number>;
  /** The bindings read outside the exports. `undefined`: not told, by an `eval` or an unread module. */
  readonly used: ReadonlySet<string> | undefined;
  /** `used` comes from a walk of the module. */
  readonly walked?: true;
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

/**
 * `read`: the scan reads the calls of the definers in this module. Its names are walked only on
 * the way to a function (`marked`: a use with a mark; or an export of an imported name), or where
 * the text may hold a direct `eval`. Elsewhere none counts.
 */
export function exportsOf(
  program: Program,
  read: boolean,
  { code, takes, marked }: { code: string; takes: Takes; marked: boolean },
): Exports {
  const names = exportedNames(program);
  if (!read) return { names, used: undefined };
  const imported = new Set(takes.takes.map((take) => take.local));
  const needed =
    marked ||
    code.includes("eval") ||
    code.includes("\\u") ||
    [...names.values()].some((to) => typeof to === "string" && imported.has(to));
  return needed ? { names, used: usedOf(program), walked: true } : { names, used: new Set() };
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

/** Why a `defineScene` of the function of a definer keeps the doubt. */
export interface Why {
  readonly fn: string;
  readonly ending: string;
}

/** One function the definers name, in the order declared, and all their ways to it. */
interface Defined {
  readonly first: SceneDefiner;
  readonly named: SceneDefiner[];
  readonly end: Named;
  readonly way: Named[];
}

/** By module and binding, the functions the definers name. */
function definedBy(files: DefinerFiles, { down }: ReturnType<typeof linksOf>) {
  const functions = new Map<string, Defined>();
  for (const [definer, file] of files) {
    const way = reached([file, definer.call], down);
    const [end, other] = way.filter(([, name]) => name.startsWith("\0"));
    // Two bindings: the name is ambiguous.
    if (!end || other) continue;
    const at = key(end[0], end[1].slice(1));
    const found = functions.get(at) ?? { first: definer, named: [], end, way: [] };
    found.named.push(definer);
    found.way.push(...way);
    functions.set(at, found);
  }
  return functions;
}

/** The end of the line for a function that is not tied, `undefined` for one that is. */
function refusal({ first: { call }, named }: Defined, tied: () => boolean): string | undefined {
  if (new Set(named.map((one) => one.optionsAt)).size > 1) {
    return `Two definers give \`${call}\` two \`optionsAt\`.`;
  }
  if (new Set(named.map((one) => one.from)).size < named.length) {
    return "Two definers name one function from one `from`.";
  }
  return tied() ? undefined : `The scan did not read every use of \`${call}\`.`;
}

/** The end of the line for a call of a tied function, or of one a copy alone would tie. */
function unpassed({ copy }: Held, place: number, what: string): string {
  if (copy?.index !== place) return `The scan did not read: ${what}.`;
  const { name } = copy;
  return `Write \`{ ...${name} }\` in place of \`${name}\`: the package uses \`${name}\` another way.`;
}

/**
 * Whether a use of the module `id` counts. `entries`: the modules the outside can import.
 * `files`: the file of the `from` of each definer. `why` is given, for a use that counts and that
 * the function of a definer holds, the reason it does.
 */
export function tieOf(
  modules: Modules,
  entries: ReadonlySet<string>,
  files: DefinerFiles,
  why?: Map<FeatureUse, Why>,
): (id: string, use: FeatureUse) => boolean {
  const definers = [...files.keys()];
  const links = linksOf(modules);
  const functions = definedBy(files, links);
  /** By tied binding, the place of the parameter its definers read. */
  const tied = new Map<string, number>();
  /** By definer of a tied function, the way to it: its takes are accounted for. */
  const accounted = new Map<GwenDefiner, readonly Named[]>();
  const refused = new Map<string, string>();
  for (const [at, one] of functions) {
    const { first, named, way, end } = one;
    const ending = refusal(one, () => isTied(modules, entries, definers, links, way, end));
    if (ending !== undefined) refused.set(at, ending);
    else {
      tied.set(at, first.optionsAt);
      for (const definer of named) accounted.set(definer, way);
    }
  }
  return (id, use) => {
    const { tie, held, via, what } = use;
    // A take that passes the function on is accounted for on the way only.
    if (via) return !accounted.get(via.definer)?.some(([on]) => !via.passes || on === id);
    if (tie && (tied.get(key(id, tie.binding)) === tie.index) !== tie.tied) return false;
    if (held === undefined) return true;
    const at = key(id, held.binding);
    const first = functions.get(at)?.first;
    if (first) {
      const ending = refused.get(at) ?? unpassed(held, first.optionsAt, what);
      why?.set(use, { fn: first.call, ending });
    }
    return true;
  };
}
