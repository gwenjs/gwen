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

import { createEngine } from "../../src/node.js";
import { activateTestWasm } from "../helpers/activate-test-wasm";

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

describe("raw engine calls", () => {
  it("no engine() call outside the bridge folder", () => {
    expect(scan("bridge", "outside")).toEqual([]);
  });

  it("the scan finds bridge/index.ts in the bridge folder", () => {
    const files = new Set(scan("bridge", "inside").map((hit) => hit.split(":")[0]));
    expect(files.has("bridge/index.ts")).toBe(true);
  });

  it("the scan lists a call and ignores a comment and the type member", () => {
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

  it("an engine without transform3d_history_ptr is a no-op for the 3D history", async () => {
    const engine = await createEngine({ physicsHz: 60, maxCatchupSteps: 2, maxDeltaSeconds: 1 });
    const seen: string[] = [];
    engine.errors.on((event) => {
      seen.push(`${event.code}:${event.message}`);
    });
    activateTestWasm(engine);
    const reader = engine.tryInject("transform:3d");
    try {
      if (reader === undefined) throw new Error("the engine does not provide transform:3d");
      reader.track(engine.createEntity());
      const raw = engine.inject("wasm:bridge").engine();
      Object.assign(raw, {
        transform3d_history_commit: () => 0,
        transform3d_history_ptr: undefined,
      });
      await engine.startExternal();
      await engine.advance(2 / 60);
      expect(engine.state).toBe("running");
      expect(seen).toEqual([]);
      // A view name registers once per engine: this succeeds only if no 3D history view exists.
      const probe = engine.memory.view({
        name: "core:transform3d-history-0",
        type: "f32",
        ptr: () => 16,
        length: () => 1,
      });
      try {
        expect(probe.array).toHaveLength(1);
      } finally {
        probe.dispose();
      }
    } finally {
      if (engine.state !== "stopped") await engine.stop();
    }
  });

  it("the frame loop resolves engine() at each step and reports its throw", async () => {
    const engine = await createEngine({ physicsHz: 60, maxCatchupSteps: 2, maxDeltaSeconds: 1 });
    const seen: string[] = [];
    engine.errors.on((event) => {
      const hook = event.context?.["hook"];
      if (typeof hook === "string") seen.push(hook);
    });
    activateTestWasm(engine);
    try {
      await engine.startExternal();
      await engine.advance(1 / 60);
      expect(seen).toEqual([]);
      const bridge = engine.inject("wasm:bridge");
      const original = bridge.engine.bind(bridge);
      let poisoned = false;
      Object.assign(bridge, {
        engine() {
          if (poisoned) throw new Error("the bridge is poisoned");
          return original();
        },
      });
      poisoned = true;
      await engine.advance(1 / 60);
      expect(seen).toContain("update_transforms");
    } finally {
      if (engine.state !== "stopped") await engine.stop();
    }
  });
});
