/**
 * The scene of a file that exports one in a list or as its default, or that has a default export
 * beside a named scene. A scene file with none of those keeps what the declaration walk read.
 */
import * as path from "node:path";
import type { CallExpression, Class, Node, Program, VariableDeclaration } from "oxc-parser";
import { getCallArgs, walk } from "../oxc/index.js";
import type { ModuleResolver } from "../pipeline/resolve-callee.js";
import type { ScanOptions } from "./index.js";
import { readScanned } from "./read.js";

/** What a scene file exports. `sceneName` is null when it has no string literal name. */
export interface SceneExport {
  readonly className: string;
  readonly sceneName: string | null;
  readonly isDefault: boolean;
  readonly isFactory: boolean;
  readonly isConst: boolean;
}

/** The binding the scenes module imports the scene of `file` under: its export name may be shared. */
export function sceneBinding(file: string): string {
  return `__gwenScene_${Buffer.from(path.basename(file, ".ts")).toString("hex")}`;
}

/** How `file` writes the scene definer it calls first, else `defineScene`: for an error hint. */
export function sceneCallName(file: string, options: ScanOptions | undefined): string {
  const { autoImports = [], definers } = options ?? {};
  const { program, resolver, code } = readScanned(file, "scanScenes", autoImports, definers);
  let written: string | undefined;
  walk(program, {
    enter(node) {
      if (node.type !== "CallExpression" || resolver.definerOf(node)?.makes !== "scene") return;
      written ??= code.slice(node.callee.start, node.callee.end);
    },
  });
  return written ?? "defineScene";
}

function stringOf(node: Node | null | undefined): string | null {
  return node?.type === "Literal" && typeof node.value === "string" ? node.value : null;
}

function variableOf(statement: Program["body"][number]): VariableDeclaration | null {
  const found = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
  return found?.type === "VariableDeclaration" ? found : null;
}

/** The top-level bindings of a `defineScene` call, by name. */
function sceneLocals(program: Program, resolver: ModuleResolver): Map<string, CallExpression> {
  const locals = new Map<string, CallExpression>();
  for (const statement of program.body) {
    for (const { id, init } of variableOf(statement)?.declarations ?? []) {
      if (id.type !== "Identifier" || init?.type !== "CallExpression") continue;
      if (resolver.resolveCallee(init) === "defineScene") locals.set(id.name, init);
    }
  }
  return locals;
}

function constScene(className: string, call: CallExpression): SceneExport {
  const sceneName = stringOf(getCallArgs(call)[0]);
  const isFactory = sceneName !== null;
  return { className, sceneName, isDefault: false, isFactory, isConst: true };
}

/** The class as a scene: it declares a literal `name`. Any other class is not one. */
function classScene(node: Class): SceneExport | undefined {
  for (const member of node.body.body) {
    if (member.type !== "PropertyDefinition" || member.static) continue;
    if (member.key.type !== "Identifier" || member.key.name !== "name") continue;
    const sceneName = stringOf(member.value);
    if (sceneName === null || node.id === null) return undefined;
    const className = node.id.name;
    return { className, sceneName, isDefault: false, isFactory: false, isConst: false };
  }
  return undefined;
}

/**
 * A named scene wins over a default export: an exported `defineScene` const, or an exported class
 * with a literal `name`. `binding` is the `className` of a default `defineScene` export.
 */
export function sceneExport(
  program: Program,
  resolver: ModuleResolver,
  binding: string,
  declared: SceneExport,
): SceneExport {
  const locals = sceneLocals(program, resolver);
  let direct: SceneExport | undefined;
  let listed: SceneExport | undefined;
  let byDefault: SceneExport | undefined;
  const defaultScene = (call: CallExpression): SceneExport => ({
    ...constScene(binding, call),
    isDefault: true,
  });

  for (const statement of program.body) {
    if (statement.type === "ExportDefaultDeclaration") {
      const { declaration } = statement;
      let call: CallExpression | undefined;
      if (declaration.type === "Identifier") call = locals.get(declaration.name);
      else if (declaration.type === "CallExpression") {
        if (resolver.resolveCallee(declaration) === "defineScene") call = declaration;
      }
      if (call !== undefined) byDefault = defaultScene(call);
    }
    if (statement.type !== "ExportNamedDeclaration" || statement.exportKind === "type") continue;
    const { declaration } = statement;
    if (declaration?.type === "ClassDeclaration") direct = classScene(declaration) ?? direct;
    for (const { id } of variableOf(statement)?.declarations ?? []) {
      const call = id.type === "Identifier" ? locals.get(id.name) : undefined;
      if (id.type === "Identifier" && call !== undefined) direct = constScene(id.name, call);
    }
    if (statement.source !== null) continue;
    for (const { local, exported, exportKind } of statement.specifiers) {
      if (exportKind === "type" || local.type !== "Identifier") continue;
      const call = locals.get(local.name);
      // A string export name (`as "x-y"`) cannot be written in the import.
      if (call === undefined || exported.type !== "Identifier") continue;
      if (exported.name === "default") byDefault = defaultScene(call);
      else listed = constScene(exported.name, call);
    }
  }

  const named = direct ?? listed;
  if (named === undefined) return byDefault ?? declared;
  // Beside a default export the named scene wins. With none, a declaration keeps what the walk read.
  const beside = byDefault !== undefined || declared.isDefault;
  return direct === undefined || beside ? named : declared;
}
