import { posix } from "node:path";
import type {
  CallExpression,
  ExportDefaultDeclaration,
  Node,
  Program,
  VariableDeclaration,
  VariableDeclarator,
} from "oxc-parser";
import { walk } from "../oxc/index.js";
import type {
  GwenCallee,
  GwenSourceTransform,
  TransformContext,
  TransformEdit,
} from "../pipeline/types.js";
import { fileName } from "./file-name.js";
import { givenName, namedDeclarators, unnamedDefault } from "./named-declarator.js";
import { unwrap } from "./unwrap.js";

const DEFAULT_LOCAL = "__gwenDefault";

type AcceptKind = "system" | "actor" | "scene" | "layout" | "zone" | "component";

interface ValueRow {
  readonly exported: string;
  readonly local: string;
  readonly kind: AcceptKind;
  readonly bindCall?: CallExpression;
  readonly exportStart?: number;
}

export function hmrAccept(
  options: { skip?: (id: string) => boolean; root?: string } = {},
): GwenSourceTransform {
  // The modules that ever defined an actor: one that no longer does still says that it ran.
  const actorModules = new Set<string>();
  return {
    name: "gwen:hmr-accept",
    run(program, ctx) {
      const root = options.root ?? "";
      // Every actor gets its file, also in a folder that gets no accept code.
      const actors = actorEdits(program, ctx, actorModules, root);
      if (options.skip?.(ctx.id) === true) return actors;
      const rows = collect(program, ctx);
      if (rows === null || rows.length === 0) return actors;
      // At one offset the order is kept: the accept code opens outside the file, closes after it.
      const open: TransformEdit[] = [];
      const close: TransformEdit[] = [];
      for (const row of rows) {
        const call = row.bindCall;
        const at = row.exportStart;
        if (call === undefined || at === undefined) continue;
        open.push({ kind: "insert", at, text: `let ${DEFAULT_LOCAL};\n` });
        open.push({ kind: "insert", at: call.start, text: `(${DEFAULT_LOCAL} = ` });
        close.push({ kind: "insert", at: call.end, text: ")" });
      }
      const block = acceptBlock(rows, moduleFile(ctx.id, root));
      return [...open, ...actors, ...close, { kind: "insert", at: ctx.code.length, text: block }];
    },
  };
}

/** The `defineActor` calls of a module. */
function actorCalls(program: Program, ctx: TransformContext): CallExpression[] {
  const calls: CallExpression[] = [];
  walk(program, {
    enter(node) {
      if (node.type !== "CallExpression") return;
      if (ctx.resolveCallee(node) === "defineActor") calls.push(node);
    },
  });
  return calls;
}

/** The names `calls` give as written: the string, else the one `gwen:actor-name` writes. */
function writtenNames(
  program: Program,
  ctx: TransformContext,
  calls: readonly CallExpression[],
): string[] {
  const hits = [...namedDeclarators(program, ctx, "defineActor")];
  const bindings = new Map(hits.map((hit) => [hit.call, hit.name]));
  const unnamed = unnamedDefault(program, ctx);
  if (unnamed !== null) bindings.set(unnamed, fileName(ctx.id, ctx.root));
  return calls.flatMap((call) => {
    const definer = ctx.definerOf(call);
    // Only `takesName` says what a definer calls its actor.
    if (definer !== null && !definer.takesName) return [];
    const given = definer === null ? undefined : givenName(call, ctx);
    if (given !== undefined) return given === null ? [] : [given];
    const first = call.arguments[0];
    if (first?.type === "Literal" && typeof first.value === "string") return [first.value];
    const binding = first?.type === "TemplateLiteral" ? undefined : bindings.get(call);
    return binding === undefined ? [] : [binding];
  });
}

/** `id` from the root of the project: a file outside it starts with `../`. */
function fromRoot(id: string, root: string): string {
  if (root === "") return moduleFile(id, root);
  return posix.relative(root.split("\\").join("/"), (id.split("?")[0] ?? id).split("\\").join("/"));
}

/** Dev: each actor goes through `ownActor`, and its module says when it ran. */
function actorEdits(
  program: Program,
  ctx: TransformContext,
  modules: Set<string>,
  root: string,
): TransformEdit[] {
  const calls = actorCalls(program, ctx);
  if (calls.length > 0) modules.add(ctx.id);
  if (!modules.has(ctx.id)) return [];
  const file = JSON.stringify(fromRoot(ctx.id, root));
  const names = JSON.stringify(writtenNames(program, ctx, calls));
  // `__gwenRun` is one function per run of the module: it tells the runs apart.
  const footer = [
    "",
    'import { ownActor as __gwenOwn, ranActorFile as __gwenRan } from "virtual:gwen/hmr";',
    "function __gwenRun() {}",
    `__gwenRan(import.meta.hot, __gwenRun, ${file}, ${names});`,
    "",
  ].join("\n");
  const owned = calls.flatMap((call): TransformEdit[] => [
    { kind: "insert", at: call.start, text: "__gwenOwn(" },
    { kind: "insert", at: call.end, text: `, __gwenRun, ${file})` },
  ]);
  return [...owned, { kind: "insert", at: ctx.code.length, text: footer }];
}

function isTypeExport(kind: string | null | undefined): boolean {
  return kind === "type";
}

function kindOf(callee: GwenCallee): AcceptKind | null {
  if (callee === "defineSystem") return "system";
  if (callee === "defineActor") return "actor";
  if (callee === "defineScene") return "scene";
  if (callee === "defineLayout") return "layout";
  if (callee === "defineZone") return "zone";
  if (callee === "defineComponent") return "component";
  return null;
}

function recognised(call: CallExpression, ctx: TransformContext): AcceptKind | null {
  const callee = ctx.resolveCallee(call);
  if (callee === null) return null;
  return kindOf(callee);
}

function acceptRow(kind: AcceptKind | null, exported: string, local: string): ValueRow | null {
  if (kind === null) return null;
  return { exported, local, kind };
}

function callOf(node: Node): CallExpression | null {
  const inner = unwrap(node);
  if (inner.type !== "CallExpression") return null;
  if (inner.optional) return null;
  return inner;
}

function moduleFile(id: string, root: string): string {
  let bare = (id.split("?")[0] ?? id).split("\\").join("/");
  let base = root.split("\\").join("/");
  if (base.endsWith("/")) base = base.slice(0, -1);
  if (base !== "" && (bare === base || bare.startsWith(`${base}/`))) bare = bare.slice(base.length);
  return bare.startsWith("/") ? bare.slice(1) : bare;
}

function variableOf(statement: Program["body"][number]): VariableDeclaration | null {
  if (statement.type === "VariableDeclaration") return statement;
  if (statement.type !== "ExportNamedDeclaration") return null;
  const declaration = statement.declaration;
  if (declaration === null || declaration.type !== "VariableDeclaration") return null;
  return declaration;
}

function bindingInit(program: Program, name: string): Node | null {
  for (const statement of program.body) {
    const declaration = variableOf(statement);
    if (declaration === null) continue;
    for (const declarator of declaration.declarations) {
      if (declarator.id.type !== "Identifier") continue;
      if (declarator.id.name !== name) continue;
      return declarator.init;
    }
  }
  return null;
}

function rowFromDeclarator(declarator: VariableDeclarator, ctx: TransformContext): ValueRow | null {
  if (declarator.id.type !== "Identifier") return null;
  const init = declarator.init;
  if (init === null) return null;
  const call = callOf(init);
  if (call === null) return null;
  return acceptRow(recognised(call, ctx), declarator.id.name, declarator.id.name);
}

function rowsFromDeclaration(
  declaration: VariableDeclaration,
  ctx: TransformContext,
): ValueRow[] | null {
  const rows: ValueRow[] = [];
  for (const declarator of declaration.declarations) {
    const row = rowFromDeclarator(declarator, ctx);
    if (row === null) return null;
    rows.push(row);
  }
  return rows;
}

/** The row of a module binding exported as `exported`, when it holds a recognised definition. */
function localRow(
  program: Program,
  ctx: TransformContext,
  local: Extract<Node, { type: "Identifier" }>,
  exported: string,
): ValueRow | null {
  if (ctx.resolveImport(local) !== null) return null;
  const init = bindingInit(program, local.name);
  if (init === null) return null;
  const call = callOf(init);
  if (call === null) return null;
  return acceptRow(recognised(call, ctx), exported, local.name);
}

function defaultRow(
  statement: ExportDefaultDeclaration,
  ctx: TransformContext,
  program: Program,
): ValueRow | null {
  const declaration = statement.declaration;
  if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
    return null;
  }
  // `export default Level`: the scene the module declares, accepted under `default`.
  if (declaration.type === "Identifier") {
    const found = localRow(program, ctx, declaration, "default");
    return found?.kind === "scene" ? found : null;
  }
  const call = callOf(declaration);
  if (call === null) return null;
  const row = acceptRow(recognised(call, ctx), "default", DEFAULT_LOCAL);
  if (row === null) return null;
  return { ...row, bindCall: call, exportStart: statement.start };
}

function collect(program: Program, ctx: TransformContext): ValueRow[] | null {
  const rows: ValueRow[] = [];
  for (const statement of program.body) {
    if (statement.type === "ExportAllDeclaration") {
      if (isTypeExport(statement.exportKind)) continue;
      return null;
    }
    if (statement.type === "ExportDefaultDeclaration") {
      const row = defaultRow(statement, ctx, program);
      if (row === null) return null;
      rows.push(row);
      continue;
    }
    if (statement.type !== "ExportNamedDeclaration") continue;
    if (isTypeExport(statement.exportKind)) continue;
    if (statement.source !== null) return null;
    const declaration = statement.declaration;
    if (declaration !== null) {
      if (declaration.type !== "VariableDeclaration") return null;
      const found = rowsFromDeclaration(declaration, ctx);
      if (found === null) return null;
      for (const row of found) rows.push(row);
      continue;
    }
    for (const spec of statement.specifiers) {
      if (isTypeExport(spec.exportKind)) continue;
      if (spec.local.type !== "Identifier" || spec.exported.type !== "Identifier") return null;
      const row = localRow(program, ctx, spec.local, spec.exported.name);
      if (row === null) return null;
      rows.push(row);
    }
  }
  // One definition exported by name and as default is listed once, under its name.
  const named = new Set(rows.filter((row) => row.exported !== "default").map((row) => row.local));
  return rows.filter((row) => row.exported !== "default" || !named.has(row.local));
}

function acceptBlock(rows: readonly ValueRow[], file: string): string {
  const pairs = rows.map((row) => `${row.exported}: ["${row.kind}", ${row.local}]`).join(", ");
  return [
    "",
    'import { applyHotUpdate as __gwenHot } from "virtual:gwen/hmr";',
    "if (import.meta.hot) {",
    `  const __gwenPrev = { ${pairs} };`,
    `  import.meta.hot.accept((next) => __gwenHot(import.meta.hot, __gwenPrev, next, ${JSON.stringify(file)}));`,
    "}",
    "",
  ].join("\n");
}
