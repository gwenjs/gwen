/**
 * Resolve callees for one module from its import table, scope index and auto-imports.
 * A `var` in a nested block of the same function is missed by ScopeTracker 0.7: the call still resolves to the import (known limit).
 */

import type { AutoImport } from "@gwenjs/kit";
import type {
  Argument,
  BindingPattern,
  CallExpression,
  MemberExpression,
  Node,
  Program,
} from "oxc-parser";
import { walk } from "../oxc/index.js";
import { calleeFor, isVirtualSource } from "./canonical.js";
import { buildImportTable, type ImportBinding } from "./import-table.js";
import { createScopeIndex, type ScopeIndex } from "./scope-index.js";
import { DEFINER_CALLEES } from "./types.js";
import type {
  GwenAstArgument,
  GwenAstNode,
  GwenCallee,
  GwenCallSite,
  GwenDefiner,
  GwenImportBinding,
} from "./types.js";
import type { ScopeTrackerNode } from "oxc-walker";

export interface ModuleResolverInput {
  readonly program: Program;
  readonly code: string;
  readonly autoImports: readonly AutoImport[];
  /** Origin binding per local import name. The barrel pass fills it before units run. */
  readonly followed: ReadonlyMap<string, GwenImportBinding>;
  readonly definers?: readonly GwenDefiner[] | undefined;
}

export interface ModuleResolver {
  resolveCallee(node: CallExpression): GwenCallee | null;
  definerOf(node: CallExpression): GwenDefiner | null;
  resolveImport(node: Node): GwenImportBinding | null;
  calls(): readonly GwenCallSite[];
  isModuleScopeBinding(name: string, at: number): boolean;
  resolveConstString(node: NamedStart): string | undefined;
  bindingOf(node: NamedStart): ScopeTrackerNode | null;
}

interface NamedStart {
  readonly name: string;
  readonly start: number;
}

/** Binding names of a `var` pattern, including a destructuring pattern. */
function addPatternNames(pattern: BindingPattern, names: Set<string>): void {
  if (pattern.type === "Identifier") {
    names.add(pattern.name);
    return;
  }
  if (pattern.type === "AssignmentPattern") {
    addPatternNames(pattern.left, names);
    return;
  }
  if (pattern.type === "ObjectPattern") {
    for (const property of pattern.properties) {
      if (property.type === "RestElement") {
        addPatternNames(property.argument, names);
        continue;
      }
      addPatternNames(property.value, names);
    }
    return;
  }
  for (const element of pattern.elements) {
    if (element === null) continue;
    if (element.type === "RestElement") {
      addPatternNames(element.argument, names);
      continue;
    }
    addPatternNames(element, names);
  }
}

/**
 * Names ScopeTracker 0.7 does not bind (`var` in a nested block, `enum`, `namespace`,
 * `import name = …`). A const of that name is not followed, or the outer string would be baked.
 */
function collectUnseenName(node: Node, names: Set<string>): void {
  if (node.type === "VariableDeclaration" && node.kind === "var") {
    for (const declarator of node.declarations) addPatternNames(declarator.id, names);
    return;
  }
  if (node.type === "TSEnumDeclaration") {
    names.add(node.id.name);
    return;
  }
  if (node.type === "TSModuleDeclaration" || node.type === "TSImportEqualsDeclaration") {
    const id = node.id;
    if (id.type === "Identifier") {
      names.add(id.name);
      return;
    }
    if (id.type !== "TSQualifiedName") return;
    let left = id.left;
    while (left.type === "TSQualifiedName") left = left.left;
    if (left.type === "Identifier") names.add(left.name);
  }
}

/** True when `value` has the public node fields. No cast: the predicate is the narrowing. */
export function isAstNode(value: unknown): value is GwenAstNode {
  if (typeof value !== "object" || value === null) return false;
  if (!("type" in value) || typeof value.type !== "string") return false;
  if (!("start" in value) || typeof value.start !== "number") return false;
  if (!("end" in value) || typeof value.end !== "number") return false;
  return true;
}

function astNode(node: Node): GwenAstNode {
  if (isAstNode(node)) return node;
  return { type: node.type, start: node.start, end: node.end };
}

/** Property name of a member. Computed members are rejected by the caller. */
function propertyName(node: MemberExpression): string | null {
  if (node.property.type !== "Identifier") return null;
  return node.property.name;
}

function declaredName(declaration: ScopeTrackerNode): string | null {
  if (declaration.type === "Import") return declaration.node.local.name;
  if (declaration.type === "Variable" || declaration.type === "Identifier") {
    return declaration.node.name;
  }
  if (declaration.type === "Function") {
    const id = declaration.node.id;
    if (id === null) return null;
    return id.name;
  }
  if (declaration.node.type === "Identifier") return declaration.node.name;
  return null;
}

function classifyArgument(argument: Argument): GwenAstArgument {
  if (argument.type === "Literal" && typeof argument.value === "string") {
    return { kind: "string", value: argument.value, start: argument.start, end: argument.end };
  }
  if (argument.type === "Literal" && typeof argument.value === "number") {
    return { kind: "number", value: argument.value, start: argument.start, end: argument.end };
  }
  return { kind: "other", node: astNode(argument), start: argument.start, end: argument.end };
}

export function createModuleResolver(input: ModuleResolverInput): ModuleResolver {
  const { program, code, autoImports, followed, definers = [] } = input;
  const scope: ScopeIndex = createScopeIndex(program);
  let table: Map<string, ImportBinding> | undefined;
  let cachedCalls: readonly GwenCallSite[] | undefined;
  let unseen: ReadonlySet<string> | undefined;

  function loadUnseen(): ReadonlySet<string> {
    if (unseen !== undefined) return unseen;
    const names = new Set<string>();
    walk(program, {
      enter(node) {
        collectUnseenName(node, names);
      },
    });
    unseen = names;
    return unseen;
  }

  function imports(): Map<string, ImportBinding> {
    if (table === undefined) table = buildImportTable(program);
    return table;
  }

  function fromAutoImport(localName: string): GwenImportBinding | null {
    for (const entry of autoImports) {
      const local = entry.as ?? entry.name;
      if (local !== localName) continue;
      return { source: entry.from, imported: entry.name };
    }
    return null;
  }

  function publish(row: ImportBinding, imported: string): GwenImportBinding | null {
    if (isVirtualSource(row.source)) return fromAutoImport(imported);
    return { source: row.source, imported };
  }

  function namespaceRow(object: NamedStart): ImportBinding | null {
    const declaration = scope.declarationAt(object.start);
    if (declaration === undefined || declaration === null) return null;
    if (declaration.type !== "Import") return null;
    const row = imports().get(object.name);
    if (row === undefined || row.kind !== "namespace") return null;
    return row;
  }

  function resolveMember(node: MemberExpression): GwenImportBinding | null {
    if (node.optional || node.computed) return null;
    const imported = propertyName(node);
    if (imported === null) return null;
    if (node.object.type !== "Identifier") return null;
    const row = namespaceRow(node.object);
    if (row === null) return null;
    return publish(row, imported);
  }

  function resolveIdentifier(node: NamedStart): GwenImportBinding | null {
    const declaration = scope.declarationAt(node.start);
    if (declaration === undefined) return null;
    if (declaration === null) return fromAutoImport(node.name);
    if (declaration.type !== "Import") return null;
    const row = imports().get(node.name);
    if (row === undefined || row.kind === "namespace") return null;
    if (isVirtualSource(row.source)) return fromAutoImport(row.imported);
    const over = followed.get(node.name);
    if (over !== undefined) return over;
    return { source: row.source, imported: row.imported };
  }

  function resolveCall(node: CallExpression): GwenImportBinding | null {
    if (node.optional) return null;
    return resolveImport(node.callee);
  }

  function resolveImport(node: Node): GwenImportBinding | null {
    if (node.type === "ChainExpression") return resolveImport(node.expression);
    if (node.type === "CallExpression") return resolveCall(node);
    if (node.type === "MemberExpression") return resolveMember(node);
    if (node.type === "Identifier") return resolveIdentifier(node);
    return null;
  }

  function definerFor({ source, imported }: GwenImportBinding): GwenDefiner | null {
    return definers.find((one) => one.call === imported && one.from === source) ?? null;
  }

  function resolveCallee(node: CallExpression): GwenCallee | null {
    const binding = resolveImport(node);
    if (binding === null) return null;
    const own = calleeFor(binding.source, binding.imported);
    if (own !== null) return own;
    const definer = definerFor(binding);
    return definer === null ? null : DEFINER_CALLEES[definer.makes];
  }

  /** A function of GWEN wins over a definer. */
  function definerOf(node: CallExpression): GwenDefiner | null {
    if (definers.length === 0) return null;
    const binding = resolveImport(node);
    if (binding === null || calleeFor(binding.source, binding.imported) !== null) return null;
    return definerFor(binding);
  }

  function toCallSite(node: CallExpression): GwenCallSite {
    const args: GwenAstArgument[] = [];
    for (const argument of node.arguments) args.push(classifyArgument(argument));
    return {
      start: node.start,
      end: node.end,
      binding: resolveImport(node),
      arguments: args,
      node: astNode(node),
    };
  }

  function collectCalls(): readonly GwenCallSite[] {
    const found: GwenCallSite[] = [];
    walk(program, {
      enter(node) {
        if (node.type !== "CallExpression") return;
        found.push(toCallSite(node));
      },
    });
    return found;
  }

  function calls(): readonly GwenCallSite[] {
    if (cachedCalls === undefined) cachedCalls = collectCalls();
    return cachedCalls;
  }

  function isModuleScopeBinding(name: string, at: number): boolean {
    if (at < 0 || at >= code.length) return false;
    const declaration = scope.declarationAt(at);
    if (declaration === undefined) return scope.isRootName(name);
    if (declaration === null) return false;
    if (declaration.scope !== "") return false;
    return declaredName(declaration) === name;
  }

  function resolveConstString(node: NamedStart): string | undefined {
    const names = loadUnseen();
    if (names.has(node.name)) return undefined;
    const declaration = scope.declarationAt(node.start);
    if (declaration === undefined || declaration === null) return undefined;
    if (declaration.type !== "Variable") return undefined;
    if (declaration.variableNode.kind !== "const") return undefined;
    for (const declarator of declaration.variableNode.declarations) {
      if (declarator.id.type !== "Identifier" || declarator.id.name !== node.name) continue;
      const init = declarator.init;
      if (init === null || init.type !== "Literal") return undefined;
      return typeof init.value === "string" ? init.value : undefined;
    }
    return undefined;
  }

  function bindingOf(node: NamedStart): ScopeTrackerNode | null {
    return loadUnseen().has(node.name) ? null : (scope.declarationAt(node.start) ?? null);
  }

  const found = { resolveCallee, resolveImport, calls, isModuleScopeBinding, resolveConstString };
  return { ...found, bindingOf, definerOf };
}
