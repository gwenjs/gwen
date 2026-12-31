/**
 * @file Finds the definers that are SURELY wrong: `from` resolves to nothing, or its module does
 * not export `call`. The files are parsed, never run. In a doubt, nothing is said.
 */

import { readFile } from "node:fs/promises";
import type { GwenDefiner } from "@gwenjs/schema";
import type { BindingPattern, ModuleExportName, Program } from "oxc-parser";
import { buildImportTable } from "./import-table.js";
import { isScriptModule, parseModule, pathWithoutQuery } from "./parse.js";

export interface DefinerDeps {
  /** The file each `from` is resolved from. */
  readonly importer: string;
  /** The resolver of Vite. A pre-bundled id is not the file of the package: give none. */
  resolve(
    specifier: string,
    importer: string,
  ): Promise<{ readonly id: string; readonly external?: boolean | "absolute" | "relative" } | null>;
}

export interface WrongDefiner {
  readonly definer: GwenDefiner;
  readonly reason: string;
}

/** A name taken from another module. */
interface Ref {
  readonly source: string;
  readonly imported: string;
}

interface ModuleExports {
  /** Each name exported; `null` when the file binds it itself. */
  readonly names: ReadonlyMap<string, Ref | null>;
  /** The sources of `export * from`. */
  readonly stars: readonly string[];
}

interface Module extends ModuleExports {
  readonly file: string;
}

/** One call of `findWrongDefiners`. */
interface Run {
  readonly deps: DefinerDeps;
  /** By file. `null`: nothing can be said of it. */
  readonly files: Map<string, Promise<ModuleExports | null>>;
}

type Declaration = Extract<Program["body"][number], { type: "ExportDefaultDeclaration" }>;
type Answer = "found" | "absent" | "doubt";
/** By file and name, the answer of each search; `null` while it runs. */
type Seen = Map<string, Answer | null>;

/** How many exports a reason lists. */
const LISTED = 10;

function textOf(name: ModuleExportName): string {
  return name.type === "Identifier" ? name.name : name.value;
}

function patternNames(pattern: BindingPattern): string[] {
  if (pattern.type === "Identifier") return [pattern.name];
  if (pattern.type === "AssignmentPattern") return patternNames(pattern.left);
  const parts =
    pattern.type === "ArrayPattern"
      ? pattern.elements
      : pattern.properties.map((each) => (each.type === "RestElement" ? each : each.value));
  return parts.flatMap((part) => {
    if (part === null) return [];
    return patternNames(part.type === "RestElement" ? part.argument : part);
  });
}

/** The names a statement declares, and whether they exist for the types only. */
function declared(node: Program["body"][number] | Declaration["declaration"]) {
  switch (node.type) {
    case "VariableDeclaration": {
      const names = node.declarations.flatMap((each) => patternNames(each.id));
      return { names, typeOnly: node.declare === true };
    }
    case "FunctionDeclaration":
    case "ClassDeclaration":
    case "TSEnumDeclaration":
    case "TSModuleDeclaration": {
      const names = node.id?.type === "Identifier" ? [node.id.name] : [];
      return { names, typeOnly: node.declare === true };
    }
    case "TSDeclareFunction":
    case "TSInterfaceDeclaration":
    case "TSTypeAliasDeclaration":
      return { names: node.id === null ? [] : [node.id.name], typeOnly: true };
    default:
      return { names: [], typeOnly: false };
  }
}

/** The top-level names of the file that are values, and those that are types. */
function localNames(program: Program) {
  const values = new Set<string>();
  const types = new Set<string>();
  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration") {
      for (const spec of statement.specifiers) {
        const inline = spec.type === "ImportSpecifier" && spec.importKind === "type";
        if (statement.importKind === "type" || inline) types.add(spec.local.name);
      }
      continue;
    }
    const exported =
      statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration";
    const node = exported ? statement.declaration : statement;
    if (node === null) continue;
    const { names, typeOnly } = declared(node);
    for (const name of names) (typeOnly ? types : values).add(name);
  }
  return { values, types };
}

/** `null` for a file with no `import` nor `export` (CommonJS), or a form not understood. */
function exportsOf(program: Program): ModuleExports | null {
  const imports = buildImportTable(program);
  const { values, types } = localNames(program);
  const names = new Map<string, Ref | null>();
  const stars: string[] = [];
  let isModule = false;
  const addLocal = (local: string, exported: string): void => {
    const row = imports.get(local);
    if (row !== undefined) names.set(exported, row.kind === "namespace" ? null : row);
    else if (values.has(local) || !types.has(local)) names.set(exported, null);
  };
  for (const statement of program.body) {
    if (statement.type === "TSExportAssignment") return null;
    if (statement.type === "ImportDeclaration") isModule = true;
    else if (statement.type === "ExportAllDeclaration") {
      isModule = true;
      if (statement.exportKind === "type") continue;
      if (statement.exported === null) stars.push(statement.source.value);
      else names.set(textOf(statement.exported), null);
    } else if (statement.type === "ExportDefaultDeclaration") {
      isModule = true;
      const node = statement.declaration;
      if (node.type === "Identifier") addLocal(node.name, "default");
      else if (!declared(node).typeOnly) names.set("default", null);
    } else if (statement.type === "ExportNamedDeclaration") {
      isModule = true;
      const { declaration, source, specifiers } = statement;
      if (declaration?.type === "TSImportEqualsDeclaration") return null;
      if (statement.exportKind === "type") continue;
      if (declaration !== null) {
        for (const name of declared(declaration).names) names.set(name, null);
      }
      for (const spec of specifiers) {
        if (spec.exportKind === "type") continue;
        const local = textOf(spec.local);
        if (source === null) addLocal(local, textOf(spec.exported));
        else names.set(textOf(spec.exported), { source: source.value, imported: local });
      }
    }
  }
  return isModule ? { names, stars } : null;
}

async function readExports(file: string): Promise<ModuleExports | null> {
  try {
    return exportsOf(parseModule(file, await readFile(file, "utf8")).program);
  } catch {
    // Unreadable or unparsable: the build says so itself when the game imports it.
    return null;
  }
}

/** The module `specifier` names; `null` when it resolves to nothing. */
async function load(
  specifier: string,
  importer: string,
  run: Run,
): Promise<Module | "doubt" | null> {
  let resolved: Awaited<ReturnType<DefinerDeps["resolve"]>>;
  try {
    resolved = await run.deps.resolve(specifier, importer);
  } catch {
    return "doubt";
  }
  if (resolved === null) return null;
  const { id, external } = resolved;
  const file = pathWithoutQuery(id);
  // `?v=` is the version Vite adds to a package file. Another query changes what a file exports.
  const query = id.slice(file.length);
  const otherQuery = query !== "" && (!query.startsWith("?v=") || query.includes("&"));
  if (external || otherQuery || !isScriptModule(file)) return "doubt";
  let read = run.files.get(file);
  if (read === undefined) {
    read = readExports(file);
    run.files.set(file, read);
  }
  const exports = await read;
  return exports === null ? "doubt" : { file, ...exports };
}

/** `null` for a cycle: the search of this file and name still runs. */
async function find(module: Module, name: string, run: Run, seen: Seen): Promise<Answer | null> {
  const key = JSON.stringify([module.file, name]);
  const known = seen.get(key);
  if (known !== undefined) return known;
  seen.set(key, null);
  const answer = await search(module, name, run, seen);
  seen.set(key, answer);
  return answer;
}

async function search(module: Module, name: string, run: Run, seen: Seen): Promise<Answer> {
  const ref = module.names.get(name);
  if (ref === null) return "found";
  if (ref !== undefined) {
    const next = await load(ref.source, module.file, run);
    if (next === null || next === "doubt") return "doubt";
    // Names that lead back to themselves: nothing is said.
    return (await find(next, ref.imported, run, seen)) ?? "doubt";
  }
  // `export *` never gives `default`.
  if (name === "default") return "absent";
  let answer: Answer = "absent";
  for (const star of module.stars) {
    const next = await load(star, module.file, run);
    if (next === null || next === "doubt") {
      answer = "doubt";
      continue;
    }
    const behind = await find(next, name, run, seen);
    if (behind === "found") return "found";
    if (behind === "doubt") answer = "doubt";
  }
  return answer;
}

/** The names `module` exports: its own, then those behind its stars. */
async function namesOf(module: Module, run: Run, listed: Set<string>): Promise<string[]> {
  listed.add(module.file);
  const names = [...module.names.keys()];
  for (const star of module.stars) {
    const next = await load(star, module.file, run);
    if (next === null || next === "doubt" || listed.has(next.file)) continue;
    const behind = await namesOf(next, run, listed);
    names.push(...behind.filter((name) => name !== "default"));
  }
  return names;
}

function absentReason(definer: GwenDefiner, exported: readonly string[]): string {
  const { call, from } = definer;
  // `call` can be a name of the file that is no value, such as a type taken from another one.
  const others = [...new Set(exported)].filter((name) => name !== call);
  let list = others
    .slice(0, LISTED)
    .map((name) => JSON.stringify(name))
    .join(", ");
  if (others.length > LISTED) list += ` and ${others.length - LISTED} more`;
  return `${JSON.stringify(from)} does not export ${JSON.stringify(call)}. It exports ${list || "nothing"}.`;
}

/** Each definer that is surely wrong, with the reason. Each file is read once for all of them. */
export async function findWrongDefiners(
  definers: readonly GwenDefiner[],
  deps: DefinerDeps,
): Promise<readonly WrongDefiner[]> {
  const run: Run = { deps, files: new Map() };
  const wrong: WrongDefiner[] = [];
  for (const definer of definers) {
    const module = await load(definer.from, deps.importer, run);
    if (module === "doubt") continue;
    if (module === null) {
      wrong.push({ definer, reason: `${JSON.stringify(definer.from)} resolves to nothing.` });
    } else if ((await find(module, definer.call, run, new Map())) === "absent") {
      const exported = await namesOf(module, run, new Set());
      wrong.push({ definer, reason: absentReason(definer, exported) });
    }
  }
  return wrong;
}
