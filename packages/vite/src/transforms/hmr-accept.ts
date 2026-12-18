import type {
  CallExpression,
  ExportDefaultDeclaration,
  Node,
  Program,
  VariableDeclaration,
  VariableDeclarator,
} from "oxc-parser";
import type {
  GwenCallee,
  GwenSourceTransform,
  TransformContext,
  TransformEdit,
} from "../pipeline/types.js";
import { ViteErrorCodes } from "../errors.generated.js";

const DEFAULT_LOCAL = "__gwenDefault";

type AcceptKind = "system" | "actor" | "scene" | "layout" | "zone" | "component" | "router";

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
  return {
    name: "gwen:hmr-accept",
    run(program, ctx) {
      if (options.skip?.(ctx.id) === true) return [];
      const rows = collect(program, ctx);
      if (rows === null) return [];
      if (rows.length === 0) return [];
      const edits: TransformEdit[] = [];
      if (!hasRouter(rows)) {
        for (const row of rows) {
          const call = row.bindCall;
          const at = row.exportStart;
          if (call === undefined || at === undefined) continue;
          edits.push({ kind: "insert", at, text: `let ${DEFAULT_LOCAL};\n` });
          edits.push({ kind: "insert", at: call.start, text: `(${DEFAULT_LOCAL} = ` });
          edits.push({ kind: "insert", at: call.end, text: ")" });
        }
      }
      edits.push({
        kind: "insert",
        at: ctx.code.length,
        text: acceptBlock(rows, moduleFile(ctx.id, options.root ?? "")),
      });
      return edits;
    },
  };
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
  if (callee === "defineSceneRouter") return "router";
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

function hasRouter(rows: readonly ValueRow[]): boolean {
  for (const row of rows) {
    if (row.kind === "router") return true;
  }
  return false;
}

function unwrap(node: Node): Node {
  let current = node;
  while (
    current.type === "ParenthesizedExpression" ||
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression" ||
    current.type === "TSTypeAssertion"
  ) {
    current = current.expression;
  }
  return current;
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

function defaultRow(statement: ExportDefaultDeclaration, ctx: TransformContext): ValueRow | null {
  const declaration = statement.declaration;
  if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
    return null;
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
      const row = defaultRow(statement, ctx);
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
      if (spec.local.type !== "Identifier") return null;
      if (ctx.resolveImport(spec.local) !== null) return null;
      const exported = spec.exported.type === "Identifier" ? spec.exported.name : null;
      if (exported === null) return null;
      const init = bindingInit(program, spec.local.name);
      if (init === null) return null;
      const call = callOf(init);
      if (call === null) return null;
      const row = acceptRow(recognised(call, ctx), exported, spec.local.name);
      if (row === null) return null;
      rows.push(row);
    }
  }
  return rows;
}

function acceptBlock(rows: readonly ValueRow[], file: string): string {
  if (hasRouter(rows)) {
    const payload = JSON.stringify({
      code: ViteErrorCodes.HMR_ROUTER_CHANGED,
      file,
      reason: "the scene router changed",
    });
    return [
      "",
      'import { requestReload as __gwenReload } from "virtual:gwen/hmr";',
      "if (import.meta.hot) {",
      `  import.meta.hot.accept(() => __gwenReload(import.meta.hot, ${payload}));`,
      "}",
      "",
    ].join("\n");
  }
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
