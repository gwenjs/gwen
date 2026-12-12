/**
 * Only the bridge folder calls the raw WASM engine object (`<x>.engine()`).
 * Every file of `packages/core/src` is read as text with the TypeScript parser. A comment and the
 * type member `engine(): {` are not calls.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src");

/** 1-based lines of every call expression `<x>.engine()` of `text`. */
function engineCallLines(fileName: string, text: string): number[] {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "engine" &&
      node.arguments.length === 0
    ) {
      lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(full));
    else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) files.push(full);
  }
  return files;
}

/** `file:line` of every `<x>.engine()` call in the files of `src/<folder>` (or outside it). */
function scan(folder: string, mode: "inside" | "outside"): string[] {
  const bridgeDir = path.join(srcRoot, folder) + path.sep;
  const hits: string[] = [];
  for (const file of sourceFiles(srcRoot)) {
    if (file.startsWith(bridgeDir) !== (mode === "inside")) continue;
    for (const line of engineCallLines(file, readFileSync(file, "utf8"))) {
      hits.push(`${path.relative(srcRoot, file).split(path.sep).join("/")}:${line}`);
    }
  }
  return hits.sort();
}

/** The reference bench scene of `@gwenjs/core/testing` reads world transforms from the raw engine. */
const BENCH_SCENE = "testing/frame-loop-scene.ts";

describe("raw engine calls", () => {
  it("no engine() call outside the bridge folder", () => {
    expect(scan("bridge", "outside").filter((hit) => !hit.startsWith(`${BENCH_SCENE}:`))).toEqual(
      [],
    );
    // The scan sees the bridge folder, a comment and the type member are not calls.
    const inside = new Set(scan("bridge", "inside").map((hit) => hit.split(":")[0]));
    expect(inside.has("bridge/index.ts")).toBe(true);
    const text = [
      "// bridge.engine() in a line comment",
      "/** wasm.engine() in a block comment */",
      "interface Loop {",
      "  engine(): { update_transforms?: () => void };",
      "}",
      "const text = 'bridge.engine()';",
      "const raw = this.bridge.engine();",
      "const maybe = owner?.engine();",
    ].join("\n");
    expect(engineCallLines("fixture.ts", text)).toEqual([7, 8]);
  });
});

describe("transformBridge", () => {
  it("an engine without the history pointers is a no-op", async () => {
    const { transformBridge } = await import("../../src/bridge/transform-bridge.js");
    const bare = transformBridge({ engine: () => ({}) });
    expect(bare.has("transform_history_ptr")).toBe(false);
    expect(bare.has("transform3d_history_ptr")).toBe(false);
    expect(bare.transformHistoryPtr(0)).toBeUndefined();
    expect(bare.transform3dHistoryPtr(1)).toBeUndefined();
    expect(bare.updateTransforms()).toBeUndefined();
    const full = transformBridge({
      engine: () => ({
        transform_history_ptr: (buffer: number) => 100 + buffer,
        transform3d_history_ptr: (buffer: number) => 200 + buffer,
      }),
    });
    expect(full.has("transform_history_ptr")).toBe(true);
    expect(full.has("transform3d_history_ptr")).toBe(true);
    expect(full.transformHistoryPtr(1)).toBe(101);
    expect(full.transform3dHistoryPtr(1)).toBe(201);
  });

  it("the view reads an export when a method runs", async () => {
    const { transformBridge } = await import("../../src/bridge/transform-bridge.js");
    const raw: { get_entity_world_x?: (index: number) => number } = {};
    const view = transformBridge({ engine: () => raw });
    expect(view.getEntityWorldX(3)).toBeUndefined();
    raw.get_entity_world_x = (index) => index * 2;
    expect(view.getEntityWorldX(3)).toBe(6);
  });

  it("engine() is resolved at each call and its throw reaches the caller", async () => {
    const { transformBridge } = await import("../../src/bridge/transform-bridge.js");
    let poisoned = false;
    const owner = {
      engine() {
        if (poisoned) throw new Error("the bridge is poisoned");
        return { translate_entity: () => undefined };
      },
    };
    expect(transformBridge(owner)).toBeDefined();
    poisoned = true;
    expect(() => transformBridge(owner)).toThrow("the bridge is poisoned");
    poisoned = false;
    expect(transformBridge(owner)).toBeDefined();
  });

  it("one view serves one raw engine object and its placement view", async () => {
    const { transformBridge, placementBridge } =
      await import("../../src/bridge/transform-bridge.js");
    const raw = {};
    const other = {};
    expect(transformBridge({ engine: () => raw })).toBe(transformBridge({ engine: () => raw }));
    expect(transformBridge({ engine: () => raw })).not.toBe(
      transformBridge({ engine: () => other }),
    );
    const owner = { engine: () => raw };
    expect(placementBridge(owner)).toBe(transformBridge(owner).placement);
    expect(placementBridge(owner)).not.toHaveProperty("bulk_destroy");
    const withBulk = { engine: () => ({ bulk_destroy: () => undefined }) };
    expect(placementBridge(withBulk)).toHaveProperty("bulk_destroy");
  });
});
