/**
 * The imports that hold a prefab: `defineActor(X, factory)`, or a definer with `takesName`, then
 * surely gives no name. Read only
 * for a default export or a wrapped call. A change of the imported file alone renames nothing.
 */

import { readFile } from "node:fs/promises";
import type { AutoImport } from "@gwenjs/kit";
import { GwenError } from "@gwenjs/schema";
import type { ExportNamedDeclaration, ModuleExportName, Node, Program } from "oxc-parser";
import { ViteErrorCodes } from "../errors.generated.js";
import { followBarrels, type BarrelDeps } from "../pipeline/barrel.js";
import { buildImportTable, type ImportBinding } from "../pipeline/import-table.js";
import { isScriptModule, parseModule } from "../pipeline/parse.js";
import { createModuleResolver, type ModuleResolver } from "../pipeline/resolve-callee.js";
import type { GwenDefiner } from "../pipeline/types.js";
import { patternNames } from "./actor-name.js";
import * as declared from "./named-declarator.js";
import { unwrap } from "./unwrap.js";

type Deps = BarrelDeps & {
  readonly autoImports: readonly AutoImport[];
  readonly definers: readonly GwenDefiner[];
};

/** The identifiers that the default export and the wrapped calls that take a name start with. */
function firstArguments(program: Program, resolver: ModuleResolver): ReadonlySet<string> {
  const names = new Set<string>();
  const add = (call: Node | null): void => {
    if (call?.type !== "CallExpression" || !declared.takesBindingName(call, resolver)) return;
    const first = call.arguments[0];
    if (first === undefined || first.type === "SpreadElement") return;
    const value = unwrap(first);
    if (value.type === "Identifier") names.add(value.name);
  };
  add(declared.defaultCall(program));
  for (const declaration of declared.topLevelVariableDeclarations(program)) {
    for (const { init } of declaration.declarations) {
      if (init !== null && unwrap(init) !== init) add(unwrap(init));
    }
  }
  return names;
}

function exportName(name: ModuleExportName): string {
  return name.type === "Identifier" ? name.name : name.value;
}

/** True when `export <declaration>` itself exports `name`. */
function declares(declaration: ExportNamedDeclaration["declaration"], name: string): boolean {
  if (declaration?.type === "VariableDeclaration") {
    const names: string[] = [];
    for (const { id } of declaration.declarations) patternNames(id, names);
    return names.includes(name);
  }
  return declaration !== null && "id" in declaration && exportsAs(declaration.id, name);
}

function exportsAs(id: Node | null | undefined, name: string): boolean {
  return id?.type === "Identifier" && id.name === name;
}

/** The script file `specifier` names, outside `node_modules`, and its program. */
async function readModule(specifier: string, deps: Deps) {
  // Vite refuses an import it cannot resolve, and fails on a module it cannot parse, on its own.
  const id = (await deps.resolve(specifier, deps.importer).catch(() => null))?.id;
  if (id === undefined || id.startsWith("\0") || id.includes("?")) return null;
  if (id.includes("/node_modules/") || !isScriptModule(id)) return null;
  const code = await readFile(id, "utf8").catch(() => null);
  if (code === null) return null;
  try {
    return { id, code, program: parseModule(id, code).program };
  } catch (caught) {
    if (caught instanceof GwenError && caught.code === ViteErrorCodes.TRANSFORM_PARSE_FAILED) {
      return null;
    }
    throw caught;
  }
}

/** Whether the import `row` holds a prefab. `undefined`: no such export was read. */
async function holdsPrefab(
  row: ImportBinding,
  deps: Deps,
  seen: Set<string>,
): Promise<boolean | undefined> {
  const module = row.kind === "namespace" ? null : await readModule(row.source, deps);
  const name = row.imported;
  if (module === null || seen.has(`${module.id}\0${name}`)) return undefined;
  seen.add(`${module.id}\0${name}`);
  const { id, code, program } = module;
  const inner: Deps = { ...deps, importer: id };
  const imports = buildImportTable(program);
  const followed = await followBarrels(imports, inner);
  const { autoImports, definers } = deps;
  const resolver = createModuleResolver({ program, code, autoImports, followed, definers });
  const topLevel = declared.topLevelVariableDeclarations(program);
  const from = (source: string, imported: string) =>
    holdsPrefab({ source, imported, kind: "named" }, inner, seen);
  /** A binding of this module: an import is followed, a declaration is read. */
  const local = async (binding: string): Promise<boolean> => {
    const own = imports.get(binding);
    if (own === undefined) return declared.isPrefabConst(binding, topLevel, resolver);
    return (await holdsPrefab(own, inner, seen)) === true;
  };

  for (const statement of program.body) {
    if (statement.type === "ExportDefaultDeclaration" && name === "default") {
      const value = unwrap(statement.declaration);
      if (value.type === "Identifier") return local(value.name);
      return declared.isPrefabCall(value, resolver);
    }
    // `export * as name`: a namespace.
    if (statement.type === "ExportAllDeclaration" && exportsAs(statement.exported, name)) {
      return false;
    }
    if (statement.type !== "ExportNamedDeclaration" || statement.exportKind === "type") continue;
    if (declares(statement.declaration, name)) {
      return declared.isPrefabConst(name, topLevel, resolver);
    }
    for (const spec of statement.specifiers) {
      if (spec.exportKind === "type" || exportName(spec.exported) !== name) continue;
      if (statement.source === null) return local(exportName(spec.local));
      return (await from(statement.source.value, exportName(spec.local))) === true;
    }
  }
  for (const statement of name === "default" ? [] : program.body) {
    if (statement.type !== "ExportAllDeclaration" || statement.exported !== null) continue;
    const found =
      statement.exportKind === "type" ? undefined : await from(statement.source.value, name);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The local names, among those a call that takes a name starts with, of imported prefabs. */
export async function importedPrefabs(
  program: Program,
  resolver: ModuleResolver,
  deps: Deps,
): Promise<ReadonlySet<string>> {
  const found = new Set<string>();
  const imports = buildImportTable(program);
  for (const local of firstArguments(program, resolver)) {
    const row = imports.get(local);
    if (row !== undefined && (await holdsPrefab(row, deps, new Set()))) found.add(local);
  }
  return found;
}
