/**
 * Core and the schema wasm surface declare no 3D export type: the type is `Physics3DWasmBridge` in `@gwenjs/physics3d`. Both
 * files are read with the TypeScript parser, the same way as `wasm-bridge-physics3d-exports.test.ts`.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CORE_BRIDGE_TS = "packages/core/src/bridge/wasm-bridge-types.ts";
const SCHEMA_SURFACE_TS = "packages/schema/src/wasm-surface.ts";
const SCHEMA_GENERATED_TS = "packages/schema/src/wasm-exports.generated.ts";
const PLUGIN_BRIDGE_TS = "packages/physics3d/src/plugin/bridge.ts";

function sourceOf(file: string): ts.SourceFile {
  expect(existsSync(path.join(repoRoot, file)), `${file} exists`).toBe(true);
  return ts.createSourceFile(
    file,
    readFileSync(path.join(repoRoot, file), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
}

/** The name of every interface, and the name of every member of any type, found anywhere in `node`. */
function declaredNames(node: ts.Node, found: { interfaces: string[]; members: string[] }): void {
  if (ts.isInterfaceDeclaration(node)) found.interfaces.push(node.name.text);
  if ((ts.isPropertySignature(node) || ts.isMethodSignature(node)) && ts.isIdentifier(node.name)) {
    found.members.push(node.name.text);
  }
  ts.forEachChild(node, (child) => declaredNames(child, found));
}

/** The text of the JSDoc block just before the interface `name`, with the comment marks removed. */
function jsdocOf(source: ts.SourceFile, name: string): string[] {
  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== name) continue;
    const ranges = ts.getLeadingCommentRanges(source.text, statement.getFullStart()) ?? [];
    const last = ranges[ranges.length - 1];
    if (last === undefined) return [];
    return source.text
      .slice(last.pos, last.end)
      .split("\n")
      .map((line) => line.replace(/^\s*(\/\*\*|\*\/|\*)\s?/, "").trimEnd());
  }
  return [];
}

describe("core and the 3D export type", () => {
  it("core declares no 3D export interface", () => {
    const core: { interfaces: string[]; members: string[] } = { interfaces: [], members: [] };
    const schema: { interfaces: string[]; members: string[] } = { interfaces: [], members: [] };
    declaredNames(sourceOf(CORE_BRIDGE_TS), core);
    declaredNames(sourceOf(SCHEMA_SURFACE_TS), schema);
    declaredNames(sourceOf(SCHEMA_GENERATED_TS), schema);
    expect(core.interfaces, "the parser read the core bridge types").toEqual(
      expect.arrayContaining(["GwenCoreWasm"]),
    );
    expect(schema.interfaces, "the parser read the schema wasm surface types").toEqual(
      expect.arrayContaining(["WasmEngineBase"]),
    );
    for (const found of [core, schema]) {
      expect({
        interfaces: found.interfaces.filter((name) => name === "WasmEnginePhysics3D"),
        members: found.members.filter((name) => name.startsWith("physics3d_")),
      }).toEqual({ interfaces: [], members: [] });
    }
  });

  it("Physics3DWasmBridge documents the body kind encoding", () => {
    const doc = jsdocOf(sourceOf(PLUGIN_BRIDGE_TS), "Physics3DWasmBridge");
    expect(doc, "the parser read the JSDoc of Physics3DWasmBridge").toContain(
      "WASM exports available in the physics3d variant.",
    );
    expect(doc).toEqual(
      expect.arrayContaining([
        "Body kind encoding used throughout this interface:",
        "- `0` — Fixed (static, infinite mass)",
        "- `1` — Dynamic (fully simulated by Rapier)",
        "- `2` — KinematicPositionBased (position driven by explicit writes)",
      ]),
    );
  });
});
