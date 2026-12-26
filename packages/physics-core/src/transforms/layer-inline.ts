/**
 * `physics:layer-inline` overwrites `L.k` from `const L = defineLayers({ ... })`.
 * No module registers this unit and no entry exports it: a later change deletes this file.
 * It keeps the const and does not tell a write of `L.k` from a read.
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
): Map<string, ReadonlyMap<string, number>> {
  const calls = defineLayersCalls(ctx, sources);
  const layers = new Map<string, ReadonlyMap<string, number>>();
  if (calls.size === 0) return layers;
  ctx.walk((node) => {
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
      if (table !== null) layers.set(name, table);
    }
  });
  return layers;
}

function layerEdits(ctx: GwenTransformContext, sources: readonly string[]): GwenTransformEdit[] {
  const layers = collectLayers(ctx, sources);
  const edits: GwenTransformEdit[] = [];
  if (layers.size === 0) return edits;
  ctx.walk((node, parent) => {
    if (node.type !== "MemberExpression") return;
    if (node["computed"] === true || node["optional"] === true) return;
    const object = nodeField(node, "object");
    const propertyName = nodeName(nodeField(node, "property"));
    const objectName = nodeName(object);
    if (object === null || propertyName === null || objectName === null) return;
    const value = layers.get(objectName)?.get(propertyName);
    if (value === undefined) return;
    if (!ctx.isModuleScopeBinding(objectName, object.start)) return;
    const text =
      parent !== null && parent.type === "MemberExpression" && parent["object"] === node
        ? `(${String(value)})`
        : String(value);
    edits.push({ kind: "overwrite", start: node.start, end: node.end, text });
  });
  return edits;
}

/**
 * Build transform `physics:layer-inline` for the package of one physics module.
 * It reads `defineLayers` imported from `source` (the package of the module) or from
 * `@gwenjs/physics-core`, and declares both as terminal sources so a barrel star binds them.
 * It raises no code.
 *
 * @param source - Package name of the module, which exports `defineLayers`.
 * @returns The build transform of that module.
 */
export function createLayerInlineTransform(source: string): GwenSourceTransform {
  const sources = source === CORE_SOURCE ? [CORE_SOURCE] : [source, CORE_SOURCE];
  const terminalSources: Record<string, readonly string[]> = {
    [CORE_SOURCE]: ["defineLayers"],
    [source]: ["defineLayers"],
  };
  return {
    name: "physics:layer-inline",
    terminalSources,
    run(_program, ctx) {
      return layerEdits(ctx, sources);
    },
  };
}
