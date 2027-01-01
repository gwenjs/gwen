// What `gwenLibrary()` would still write in one built file: names, `deps`, async contexts, not the
// speed units. A context counts only before a plain call: no method of an object, no global. A
// `var` of a nested block is not bound: its call reads as a global one.
// One false alarm: `for (await using f = open(); ...; ...) { call(); }` releases after the loop.

import type { Node, Program } from "oxc-parser";
import { walk } from "../oxc/index.js";
import { actorName } from "../transforms/actor-name.js";
import { asyncContext } from "../transforms/async-context.js";
import { layoutName } from "../transforms/layout-name.js";
import { topLevelVariableDeclarations } from "../transforms/named-declarator.js";
import { prefabName } from "../transforms/prefab-name.js";
import { systemName } from "../transforms/system-name.js";
import { parseModule } from "./parse.js";
import { createModuleResolver } from "./resolve-callee.js";
import { createScopeIndex, type ScopeIndex } from "./scope-index.js";
import { createContext } from "./transform-pipeline.js";
import type { GwenSourceTransform } from "./types.js";

const UNITS: readonly GwenSourceTransform[] = [
  asyncContext,
  systemName,
  actorName,
  prefabName,
  layoutName,
];

/** A file without one of these words has nothing the units write in: it costs no parse. */
export const WORDS = [
  "defineActor",
  "definePrefab",
  "defineSystem",
  "defineLayout",
  "onEnter",
  "onExit",
  "onPreload",
  "withAsyncContext",
];

const isFunction = ({ type }: Node): boolean => type.includes("Function");

/** Where the part of a loop that runs again starts. */
function repeatedFrom(node: Node): number | undefined {
  if (node.type === "ForStatement") return (node.test ?? node.update ?? node.body).start;
  if (node.type === "ForOfStatement" || node.type === "ForInStatement") return node.body.start;
  return node.type === "WhileStatement" || node.type === "DoWhileStatement"
    ? node.start
    : undefined;
}

/** From where `node` has waited. An `await using` waits where its block ends. */
function waitedAt(node: Node, parent: Node | null): number | undefined {
  if (node.type === "AwaitExpression") return node.end;
  if (node.type === "ForOfStatement") return node.await ? node.body.start : undefined;
  return node.type === "VariableDeclaration" && node.kind === "await using"
    ? parent?.end
    : undefined;
}

/** Whether `handler` calls a function by its name after one of its own `await`, or in its loop. */
function callsAfterAwait(handler: Node, scope: ScopeIndex): boolean {
  const loops: number[] = [];
  let [from, lastCall, depth] = [Infinity, 0, 0];
  walk(handler, {
    enter(node, parent) {
      if (node !== handler && isFunction(node)) depth += 1;
      if (node.type === "CallExpression" && node.callee.type === "Identifier") {
        // Not `bindingOf`: it gives up on a name that any `var` of the file also has.
        if (scope.declarationAt(node.callee.start) !== null) {
          lastCall = Math.max(lastCall, node.end);
        }
      }
      if (depth > 0) return;
      const loop = repeatedFrom(node);
      if (loop !== undefined) loops.push(loop);
      const at = waitedAt(node, parent);
      if (at !== undefined) from = Math.min(from, at, loops[0] ?? at);
    },
    leave(node) {
      if (node !== handler && isFunction(node)) depth -= 1;
      else if (depth === 0 && repeatedFrom(node) !== undefined) loops.pop();
    },
  });
  return lastCall > from;
}

/** Whether the innermost async function that holds the offset `at` needs the context. */
function missedAt(program: Program): (at: number) => boolean {
  const scope = createScopeIndex(program);
  const handlers: Node[] = [];
  walk(program, {
    enter(node) {
      if (isFunction(node) && "async" in node && node.async) handlers.unshift(node);
    },
  });
  return (at) => {
    const holder = handlers.find(({ start, end }) => at > start && at <= end);
    return holder !== undefined && callsAfterAwait(holder, scope);
  };
}

const FILE = "built.js";

/** The variables of the top-level declarations that hold one of the edits at `offsets`. */
function definitionsAt(program: Program, offsets: readonly number[]): string[] {
  const holds = ({ start, end }: { start: number; end: number }): boolean =>
    offsets.some((at) => at > start && at <= end);
  const names: string[] = [];
  for (const declaration of topLevelVariableDeclarations(program)) {
    if (!holds(declaration)) continue;
    const held = declaration.declarations.filter(holds);
    for (const { id } of held.length > 0 ? held : declaration.declarations) {
      if (id.type === "Identifier") names.push(id.name);
    }
  }
  return names;
}

/** The definitions `gwenLibrary()` would still write in (`[]`: none), else `undefined`. */
export async function notCompiled(code: string): Promise<string[] | undefined> {
  if (!WORDS.some((word) => code.includes(word))) return undefined;
  let parsed: ReturnType<typeof parseModule>;
  try {
    parsed = parseModule(FILE, code);
  } catch {
    return undefined;
  }
  const { program, comments } = parsed;
  // A bundler writes `const` as `var`, and two units read `const` only.
  for (const declaration of topLevelVariableDeclarations(program)) {
    if (declaration.kind === "var") declaration.kind = "const";
  }
  const resolver = createModuleResolver({ program, code, autoImports: [], followed: new Map() });
  const context = createContext(
    FILE,
    code,
    comments,
    resolver,
    undefined,
    program,
    [],
    undefined,
    "",
    new Set(),
  );
  const offsets: number[] = [];
  const missed = missedAt(program);
  for (const unit of UNITS) {
    try {
      for (const edit of await unit.run(program, context)) {
        const at = edit.kind === "insert" ? edit.at : edit.start;
        if (unit !== asyncContext || missed(at)) offsets.push(at);
      }
    } catch {
      // The other units still count.
    }
  }
  return offsets.length === 0 ? undefined : definitionsAt(program, offsets);
}
