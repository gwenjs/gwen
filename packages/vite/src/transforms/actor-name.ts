/**
 * `gwen:actor-name` inserts `"Name", ` into a `defineActor` declarator.
 * Any declaration kind and any declarator of a multi-declarator declaration is named.
 * A string or template first argument stays the name. Zero arguments receive
 * the name inside the parentheses. Destructuring is left unchanged. `export default` of a surely
 * unnamed call takes the name of its file, and no dependency. `definePrefab`: `gwen:prefab-name`.
 * `useActor` calls in the factory become the `deps` option of the call, after the
 * author's (`actor-deps.ts`), unless the module already assigns that list. The actor
 * itself is left out. A dependency declared later in the same declaration keeps one
 * assignment after it. A wrapped call (see `named-declarator.ts`) gets its name only. A written
 * `deps`, or a factory in parentheses, skips a local, a parameter or a name declared after: no error.
 *
 * Definers: every one with `takesName` is named here, a system or a prefab included. The needs of
 * an actor definer are read in all its arguments and assigned after the declaration: its function
 * would not know a `deps` argument. A function passed by name is not read.
 */

import type {
  Argument,
  ArrowFunctionExpression,
  AssignmentTarget,
  BindingPattern,
  CallExpression,
  Class,
  Function,
  Node,
  Program,
  VariableDeclaration,
} from "oxc-parser";
import { walk, type WalkerThisContextEnter } from "../oxc/index.js";
import { ViteErrorCodes } from "../errors.generated.js";
import type { NamedDeclarator } from "./named-declarator.js";
import {
  givenName,
  namedDeclarators,
  topLevelVariableDeclarations,
  unnamedDefault,
} from "./named-declarator.js";
import { fileName } from "./file-name.js";
import { DEPS_HELPER, depsStatement, isJoined, optionEdits, writesDeps } from "./actor-deps.js";
import type { GwenSourceTransform, TransformContext, TransformEdit } from "../pipeline/types.js";

const MODULE_SCOPE_HINT =
  "Declare the actor at module scope or pass it through the factory arguments.";

type NameKind = "absent" | "string" | "template" | "value";

function nameKind(call: CallExpression): NameKind {
  const first = call.arguments[0];
  if (first === undefined) return "absent";
  if (first.type === "TemplateLiteral") return "template";
  if (first.type === "Literal" && typeof first.value === "string") return "string";
  return "value";
}

interface FactoryArgument {
  readonly factory: ArrowFunctionExpression | Function;
  readonly index: number;
  readonly parenthesised: boolean;
}

/** The last argument that is a function, parentheses aside, and its index. */
function lastFunctionArgument(call: CallExpression): FactoryArgument | null {
  for (let index = call.arguments.length - 1; index >= 0; index -= 1) {
    let value: Node | undefined = call.arguments[index];
    while (value?.type === "ParenthesizedExpression") value = value.expression;
    if (value?.type === "ArrowFunctionExpression" || value?.type === "FunctionExpression") {
      return { factory: value, index, parenthesised: value !== call.arguments[index] };
    }
  }
  return null;
}

function isPluginDepsTarget(target: AssignmentTarget, actorName: string): boolean {
  if (target.type !== "MemberExpression" || target.computed) return false;
  if (target.property.type !== "Identifier" || target.property.name !== "_deps") return false;
  const object = target.object;
  if (object.type !== "MemberExpression" || object.computed) return false;
  if (object.property.type !== "Identifier" || object.property.name !== "_plugin") return false;
  return object.object.type === "Identifier" && object.object.name === actorName;
}

function hasExistingDeps(program: Program, actorName: string): boolean {
  let found = false;
  walk(program, {
    enter(node) {
      if (found || node.type !== "ExpressionStatement") return;
      const expression = node.expression;
      if (expression.type !== "AssignmentExpression" || expression.operator !== "=") return;
      if (isPluginDepsTarget(expression.left, actorName)) found = true;
    },
  });
  return found;
}

/** Whitespace before the declaration on its line. Anything else means no indent. */
function lineIndent(code: string, at: number): string {
  const lineStart = code.lastIndexOf("\n", at - 1) + 1;
  const prefix = code.slice(lineStart, at);
  for (let index = 0; index < prefix.length; index += 1) {
    const char = prefix.charCodeAt(index);
    if (char !== 32 && char !== 9) return "";
  }
  return prefix;
}

export function patternNames(pattern: BindingPattern, names: string[]): void {
  if (pattern.type === "Identifier") {
    names.push(pattern.name);
    return;
  }
  if (pattern.type === "AssignmentPattern") {
    patternNames(pattern.left, names);
    return;
  }
  if (pattern.type === "ObjectPattern") {
    for (const property of pattern.properties) {
      if (property.type === "RestElement") {
        patternNames(property.argument, names);
        continue;
      }
      patternNames(property.value, names);
    }
    return;
  }
  for (const element of pattern.elements) {
    if (element === null) continue;
    if (element.type === "RestElement") {
      patternNames(element.argument, names);
      continue;
    }
    patternNames(element, names);
  }
}

function recordVariable(declaration: VariableDeclaration, starts: Map<string, number>): void {
  const names: string[] = [];
  for (const declarator of declaration.declarations) patternNames(declarator.id, names);
  for (const name of names) {
    if (!starts.has(name)) starts.set(name, declaration.start);
  }
}

function recordClass(declaration: Class, starts: Map<string, number>): void {
  if (declaration.id === null) return;
  if (!starts.has(declaration.id.name)) starts.set(declaration.id.name, declaration.start);
}

/** Top-level `const` / `let` / `var` / `class` starts. Imports and functions are exempt. */
function laterBindings(program: Program): ReadonlyMap<string, number> {
  const starts = new Map<string, number>();
  for (const statement of program.body) {
    if (statement.type === "VariableDeclaration") {
      recordVariable(statement, starts);
      continue;
    }
    if (statement.type === "ClassDeclaration") {
      recordClass(statement, starts);
      continue;
    }
    if (statement.type !== "ExportNamedDeclaration" || statement.declaration === null) continue;
    const declaration = statement.declaration;
    if (declaration.type === "VariableDeclaration") recordVariable(declaration, starts);
    if (declaration.type === "ClassDeclaration") recordClass(declaration, starts);
  }
  return starts;
}

interface FoundDeps {
  readonly names: readonly string[];
  /** A name is declared later in the same declaration: only a statement can read it. */
  readonly late: boolean;
}

function collectActorDeps(
  roots: readonly Node[],
  hit: NamedDeclarator,
  { written, parenthesised }: { readonly written: boolean; readonly parenthesised: boolean },
  later: ReadonlyMap<string, number>,
  checkDeclaredAfter: boolean,
  ctx: TransformContext,
): FoundDeps {
  const actorName = hit.name;
  const declarators = hit.declaration.declarations;
  const nextNames: string[] = [];
  for (const { id } of declarators.slice(declarators.indexOf(hit.declarator) + 1)) {
    patternNames(id, nextNames);
  }
  const next = new Set(nextNames);
  const ordered: string[] = [];
  const seen = new Set<string>();
  let late = false;
  const visitor = {
    enter(this: WalkerThisContextEnter, node: Node) {
      if (node.type !== "CallExpression") return;
      const callee = ctx.resolveCallee(node);
      if (callee === "defineActor") {
        this.skip();
        return;
      }
      if (callee !== "useActor") return;
      const arg: Argument | undefined = node.arguments[0];
      if (arg === undefined || arg.type !== "Identifier") return;
      const dep = arg.name;
      const moduleScope = ctx.isModuleScopeBinding(dep, arg.start);
      const declaredAt = later.get(dep);
      const after = declaredAt !== undefined && declaredAt > hit.declaration.end;
      // A written `deps` or a factory in parentheses: the call builds whatever its factory holds.
      if ((written || parenthesised) && (!moduleScope || after)) return;
      // With a written `deps`, a later name of the same declaration is left out too.
      if (written && next.has(dep)) return;
      if (!moduleScope) {
        ctx.raise(
          ViteErrorCodes.TRANSFORM_UNSUPPORTED,
          node,
          `useActor(${dep}) inside ${actorName}: ${dep} is not a module-scope binding.`,
          MODULE_SCOPE_HINT,
        );
      }
      if (checkDeclaredAfter && after) {
        ctx.raise(
          ViteErrorCodes.TRANSFORM_UNSUPPORTED,
          node,
          `useActor(${dep}) inside ${actorName}: ${dep} is declared after ${actorName}.`,
          MODULE_SCOPE_HINT,
        );
      }
      // `useActor` registers an actor before its list: its own name is not needed there.
      if (dep === actorName || seen.has(dep)) return;
      if (next.has(dep)) late = true;
      seen.add(dep);
      ordered.push(dep);
    },
  };
  for (const root of roots) walk(root, visitor);
  return { names: ordered, late };
}

interface ActorDeps extends FoundDeps {
  /** Where the factory argument ends, its parentheses included. */
  readonly factoryEnd: number;
  /** The argument after the factory. */
  readonly options: Argument | undefined;
  /** The list the call built is kept: that of a definer. */
  readonly kept?: true;
}

function dependencyNames(
  program: Program,
  hit: NamedDeclarator,
  ctx: TransformContext,
  later: ReadonlyMap<string, number>,
  topLevel: ReadonlySet<VariableDeclaration>,
): ActorDeps | null {
  if (hasExistingDeps(program, hit.name)) return null;
  if (ctx.definerOf(hit.call) !== null) {
    const how = { written: false, parenthesised: false };
    const args = hit.call.arguments;
    const read = collectActorDeps(args, hit, how, later, topLevel.has(hit.declaration), ctx);
    // Only a statement: the function of a package takes no `deps` argument.
    return { ...read, late: true, kept: true, factoryEnd: 0, options: undefined };
  }
  const found = lastFunctionArgument(hit.call);
  const argument = found === null ? undefined : hit.call.arguments[found.index];
  if (found === null || argument === undefined) return null;
  const options = hit.call.arguments[found.index + 1];
  if (options !== undefined && isJoined(options)) return null;
  const written = options !== undefined && writesDeps(options);
  const deps = collectActorDeps(
    [found.factory],
    hit,
    { written, parenthesised: found.parenthesised },
    later,
    topLevel.has(hit.declaration),
    ctx,
  );
  return { ...deps, factoryEnd: argument.end, options };
}

/** `name` as the first argument of `call`. */
function nameEdit(call: CallExpression, name: string): TransformEdit {
  const text = JSON.stringify(name);
  const first = call.arguments[0];
  if (first === undefined) return { kind: "insert", at: call.end - 1, text };
  return { kind: "insert", at: first.start, text: `${text}, ` };
}

/** `gwen:system-name` and `gwen:prefab-name` leave the definers of these two to this unit. */
const NAMED = ["defineActor", "defineSystem", "definePrefab"] as const;

export const actorName: GwenSourceTransform = {
  name: "gwen:actor-name",
  run(program, ctx) {
    const edits: TransformEdit[] = [];
    const later = laterBindings(program);
    const topLevel = topLevelVariableDeclarations(program);
    let helper = false;
    for (const hit of namedDeclarators(program, ctx, NAMED)) {
      const actor = ctx.resolveCallee(hit.call) === "defineActor";
      const definer = ctx.definerOf(hit.call);
      if (definer === null && !actor) continue;
      const skipped = hit.wrapped || !actor;
      const deps = skipped ? null : dependencyNames(program, hit, ctx, later, topLevel);
      const kind = nameKind(hit.call);
      const unnamed =
        definer === null
          ? kind !== "string" && kind !== "template"
          : definer.takesName && givenName(hit.call, ctx) === undefined;
      if (unnamed) edits.push(nameEdit(hit.call, hit.name));
      if (deps === null || deps.names.length === 0) continue;
      // A spread argument hides the options: the list can only be assigned.
      if (deps.late || deps.options?.type === "SpreadElement") {
        const indent = lineIndent(ctx.code, hit.declaration.start);
        const kept = deps.kept || deps.options !== undefined;
        const statement = depsStatement(hit.name, deps.names, kept);
        edits.push({ kind: "insert", at: hit.declaration.end, text: `\n${indent}${statement}` });
        continue;
      }
      const joined = optionEdits(deps.factoryEnd, deps.options, deps.names);
      edits.push(...joined.edits);
      helper ||= joined.helper;
    }
    const byDefault = unnamedDefault(program, ctx);
    if (byDefault !== null) edits.push(nameEdit(byDefault, fileName(ctx.id, ctx.root)));
    if (helper) edits.push({ kind: "insert", at: ctx.code.length, text: DEPS_HELPER });
    return edits;
  },
};
