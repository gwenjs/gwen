/**
 * `physics:layer-inline` overwrites `L.k` from `const L = defineLayers({ ... })`.
 * The const is removed only when `L` has no remaining reference.
 * Values stay in the uint32 domain (`>>> 0`), and `>>` shifts unsigned.
 *
 * Written on the public transform context only: `calls()` gives the `defineLayers`
 * callee, `walk` gives the nodes, `isModuleScopeBinding` checks the scope.
 *
 * @module
 */

import type {
  GwenAstNode,
  GwenSourceTransform,
  GwenTransformContext,
  GwenTransformEdit,
} from "@gwenjs/schema";

/** The shared layer package: it exports `defineLayers` for every dimension package. */
const CORE_SOURCE = "@gwenjs/physics-core";

interface LayerConst {
  readonly declaration: GwenAstNode;
  readonly exported: boolean;
  readonly values: ReadonlyMap<string, number>;
  rewrites: number;
  refs: number;
}

function isNode(value: unknown): value is GwenAstNode {
  if (typeof value !== "object" || value === null) return false;
  if (!("type" in value) || typeof value.type !== "string") return false;
  if (!("start" in value) || typeof value.start !== "number") return false;
  return "end" in value && typeof value.end === "number";
}

function nodeField(node: GwenAstNode, key: string): GwenAstNode | null {
  const value = node[key];
  return isNode(value) ? value : null;
}

function nodeList(node: GwenAstNode, key: string): readonly unknown[] {
  const value = node[key];
  return Array.isArray(value) ? value : [];
}

function nodeName(node: GwenAstNode | null): string | null {
  if (node === null || node.type !== "Identifier") return null;
  const name = node["name"];
  return typeof name === "string" ? name : null;
}

function rangeKey(node: GwenAstNode): string {
  return `${String(node.start)}:${String(node.end)}`;
}

function evalConstInt(node: GwenAstNode | null): number | null {
  if (node === null) return null;
  if (node.type === "ParenthesizedExpression") return evalConstInt(nodeField(node, "expression"));
  if (node.type === "Literal") {
    const value = node["value"];
    if (typeof value !== "number" || !Number.isInteger(value)) return null;
    if (value < 0 || value > 4294967295) return null;
    return value >>> 0;
  }
  if (node.type === "UnaryExpression") {
    if (node["operator"] !== "~") return null;
    const inner = evalConstInt(nodeField(node, "argument"));
    if (inner === null) return null;
    return ~inner >>> 0;
  }
  if (node.type !== "BinaryExpression") return null;
  return evalBinary(node);
}

function evalBinary(node: GwenAstNode): number | null {
  const operator = node["operator"];
  if (
    operator !== "<<" &&
    operator !== ">>" &&
    operator !== ">>>" &&
    operator !== "|" &&
    operator !== "&" &&
    operator !== "^"
  ) {
    return null;
  }
  const left = evalConstInt(nodeField(node, "left"));
  const right = evalConstInt(nodeField(node, "right"));
  if (left === null || right === null) return null;
  if (operator === "<<") return (left << right) >>> 0;
  if (operator === ">>") return left >>> right;
  if (operator === ">>>") return left >>> right;
  if (operator === "|") return (left | right) >>> 0;
  if (operator === "&") return (left & right) >>> 0;
  return (left ^ right) >>> 0;
}

function staticKey(key: GwenAstNode | null): string | null {
  if (key === null) return null;
  if (key.type === "Identifier") return nodeName(key);
  if (key.type !== "Literal") return null;
  const value = key["value"];
  return typeof value === "string" ? value : null;
}

/** `null` skips the whole declaration: one bad property means no edit. */
function readTable(argument: GwenAstNode | undefined): Map<string, number> | null {
  if (argument === undefined || argument.type !== "ObjectExpression") return null;
  const table = new Map<string, number>();
  for (const property of nodeList(argument, "properties")) {
    if (!isNode(property) || property.type !== "Property") return null;
    if (property["computed"] === true || property["shorthand"] === true) return null;
    if (property["method"] === true || property["kind"] !== "init") return null;
    const key = staticKey(nodeField(property, "key"));
    if (key === null) return null;
    const value = evalConstInt(nodeField(property, "value"));
    if (value === null) return null;
    table.set(key, value);
  }
  return table;
}

function isWriteTarget(member: GwenAstNode, parent: GwenAstNode | null): boolean {
  if (parent === null) return false;
  if (parent.type === "AssignmentExpression" && parent["left"] === member) return true;
  if (parent.type === "UpdateExpression" && parent["argument"] === member) return true;
  return (
    parent.type === "UnaryExpression" &&
    parent["operator"] === "delete" &&
    parent["argument"] === member
  );
}

/**
 * The walker only yields the immediate parent. A member inside `{ p: L.a }` is a
 * read, while the same shape under an assignment pattern or a `for` left is a write.
 * Those write targets are collected by start offset before the rewrite walk.
 */
function collectPatternMembers(node: GwenAstNode | null, starts: Set<number>): void {
  if (node === null) return;
  if (node.type === "MemberExpression") {
    starts.add(node.start);
    return;
  }
  if (node.type === "AssignmentPattern") {
    collectPatternMembers(nodeField(node, "left"), starts);
    return;
  }
  if (node.type === "RestElement") {
    collectPatternMembers(nodeField(node, "argument"), starts);
    return;
  }
  if (node.type === "ObjectPattern") {
    for (const property of nodeList(node, "properties")) {
      if (!isNode(property)) continue;
      if (property.type === "RestElement") {
        collectPatternMembers(nodeField(property, "argument"), starts);
        continue;
      }
      collectPatternMembers(nodeField(property, "value"), starts);
    }
    return;
  }
  if (node.type !== "ArrayPattern") return;
  for (const element of nodeList(node, "elements")) {
    if (isNode(element)) collectPatternMembers(element, starts);
  }
}

function patternMemberStarts(ctx: GwenTransformContext): Set<number> {
  const starts = new Set<number>();
  ctx.walk((node) => {
    if (node.type === "AssignmentExpression") {
      collectPatternMembers(nodeField(node, "left"), starts);
      return;
    }
    if (node.type !== "ForInStatement" && node.type !== "ForOfStatement") return;
    const left = nodeField(node, "left");
    if (left === null || left.type === "VariableDeclaration") return;
    collectPatternMembers(left, starts);
  });
  return starts;
}

/** Property names, non-shorthand keys, labels, and the declarator id are not references. */
function isSkippedIdentifier(node: GwenAstNode, parent: GwenAstNode | null): boolean {
  if (parent === null) return false;
  if (parent.type === "VariableDeclarator" && parent["id"] === node) return true;
  if (
    parent.type === "MemberExpression" &&
    parent["computed"] === false &&
    parent["property"] === node
  ) {
    return true;
  }
  if (
    parent.type === "Property" &&
    parent["computed"] === false &&
    parent["shorthand"] === false &&
    parent["key"] === node
  ) {
    return true;
  }
  if (parent.type === "LabeledStatement" && parent["label"] === node) return true;
  if (parent.type === "BreakStatement" && parent["label"] === node) return true;
  return parent.type === "ContinueStatement" && parent["label"] === node;
}

/** Ranges of the calls that resolve to an import of `defineLayers`, with their first argument. */
function defineLayersCalls(
  ctx: GwenTransformContext,
  sources: readonly string[],
): Map<string, GwenAstNode | undefined> {
  const found = new Map<string, GwenAstNode | undefined>();
  for (const site of ctx.calls()) {
    const binding = site.binding;
    if (binding === null || binding.imported !== "defineLayers") continue;
    if (!sources.includes(binding.source)) continue;
    const first = site.arguments[0];
    found.set(rangeKey(site.node), first?.kind === "other" ? first.node : undefined);
  }
  return found;
}

function collectLayers(
  ctx: GwenTransformContext,
  sources: readonly string[],
): Map<string, LayerConst> {
  const calls = defineLayersCalls(ctx, sources);
  const layers = new Map<string, LayerConst>();
  if (calls.size === 0) return layers;
  ctx.walk((node, parent) => {
    if (node.type !== "VariableDeclaration" || node["kind"] !== "const") return;
    for (const declarator of nodeList(node, "declarations")) {
      if (!isNode(declarator)) continue;
      const id = nodeField(declarator, "id");
      const init = nodeField(declarator, "init");
      const name = nodeName(id);
      if (id === null || name === null) continue;
      if (init === null || init.type !== "CallExpression") continue;
      if (!calls.has(rangeKey(init))) continue;
      if (!ctx.isModuleScopeBinding(name, id.start)) continue;
      const table = readTable(calls.get(rangeKey(init)));
      if (table === null) continue;
      layers.set(name, {
        declaration: node,
        exported: parent !== null && parent.type === "ExportNamedDeclaration",
        values: table,
        rewrites: 0,
        refs: 0,
      });
    }
  });
  return layers;
}

function layerEdits(ctx: GwenTransformContext, sources: readonly string[]): GwenTransformEdit[] {
  const layers = collectLayers(ctx, sources);
  const edits: GwenTransformEdit[] = [];
  if (layers.size === 0) return edits;
  const consumed = new Set<number>();
  const patternMembers = patternMemberStarts(ctx);
  ctx.walk((node, parent) => {
    if (node.type === "MemberExpression") {
      if (node["computed"] === true || node["optional"] === true) return;
      const property = nodeField(node, "property");
      const object = nodeField(node, "object");
      const propertyName = nodeName(property);
      const objectName = nodeName(object);
      if (property === null || object === null) return;
      if (propertyName === null || objectName === null) return;
      const binding = layers.get(objectName);
      if (binding === undefined) return;
      if (!ctx.isModuleScopeBinding(objectName, object.start)) return;
      const value = binding.values.get(propertyName);
      if (value === undefined) return;
      if (patternMembers.has(node.start)) return;
      if (isWriteTarget(node, parent)) return;
      consumed.add(object.start);
      binding.rewrites += 1;
      const text =
        parent !== null && parent.type === "MemberExpression" && parent["object"] === node
          ? `(${String(value)})`
          : String(value);
      edits.push({ kind: "overwrite", start: node.start, end: node.end, text });
      return;
    }
    const name = nodeName(node);
    if (name === null) return;
    if (isSkippedIdentifier(node, parent)) return;
    const binding = layers.get(name);
    if (binding === undefined) return;
    if (!ctx.isModuleScopeBinding(name, node.start)) return;
    if (consumed.has(node.start)) return;
    binding.refs += 1;
  });

  for (const binding of layers.values()) {
    if (
      binding.rewrites > 0 &&
      binding.refs === 0 &&
      !binding.exported &&
      nodeList(binding.declaration, "declarations").length === 1
    ) {
      edits.push({
        kind: "remove",
        start: binding.declaration.start,
        end: binding.declaration.end,
      });
    }
  }
  return edits;
}

/**
 * Build transform `physics:layer-inline` of one physics module, registered by `definePhysicsModule`.
 * It reads `defineLayers` imported from `source` (the package of the module) or from
 * `@gwenjs/physics-core`, and declares both as terminal sources so a barrel star binds them.
 * It raises no code.
 *
 * @param source - Package name of the module, which exports `defineLayers`.
 * @param terminalNames - Other names the package exports that a barrel star must bind to it.
 * @returns The build transform of that module.
 */
export function createLayerInlineTransform(
  source: string,
  terminalNames: readonly string[] = [],
): GwenSourceTransform {
  const sources = source === CORE_SOURCE ? [CORE_SOURCE] : [source, CORE_SOURCE];
  const terminalSources: Record<string, readonly string[]> = {
    [CORE_SOURCE]: ["defineLayers"],
    [source]: ["defineLayers", ...terminalNames],
  };
  return {
    name: "physics:layer-inline",
    terminalSources,
    run(_program, ctx) {
      return layerEdits(ctx, sources);
    },
  };
}
