/**
 * Two orders were tuned on purpose and nothing else fails when they move.
 * `970087ffe`: the entries reach the transform errors first, then the other error classes in
 * the order below, which cuts the `hello-light` gzip size. `2e95f133e`: `errors.table.json` lists `HISTORY_BUFFERS_UNAVAILABLE`
 * right after `OUTSIDE_LAYOUT_CONTEXT`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file: string): string => readFileSync(path.join(coreRoot, file), "utf8");

describe("tuned orders", () => {
  it("entries import the transform errors first", () => {
    const classOrder = (file: string): string[] => {
      const names = [
        ...read(file).matchAll(/"[./]*\/core\/error-classes\/([\w-]+)(?:\.js)?"/g),
      ].map((found) => found[1] ?? "");
      return names.filter((name, at) => names.indexOf(name) === at);
    };
    const tuned = [
      "transform",
      "plugin",
      "wasm",
      "component",
      "engine-state",
      "actor",
      "hooks",
      "scene-router",
    ];
    expect(classOrder("src/index.ts")).toEqual(tuned);
    const fromErrors = classOrder("src/errors.ts");
    expect(fromErrors[0]).toBe("transform");
    expect(fromErrors).toEqual(tuned.filter((name) => fromErrors.includes(name)));
    // `hooks/hook-name.ts` is the first module of the build graph to reach an error class.
    const barrel = [...read("src/core/error-classes/index.ts").matchAll(/from "\.\/([\w-]+)";/g)];
    expect(barrel.map((found) => found[1])).toEqual(tuned);
    expect(read("src/hooks/hook-name.ts")).toContain('from "../core/error-classes/index.js"');
  });

  it("HISTORY_BUFFERS_UNAVAILABLE keeps its position", () => {
    const names = [...read("errors.table.json").matchAll(/^\s*\{ "name": "(\w+)"/gm)].map(
      (found) => found[1],
    );
    const at = names.indexOf("HISTORY_BUFFERS_UNAVAILABLE");
    expect(names.slice(at - 1, at + 2)).toEqual([
      "OUTSIDE_LAYOUT_CONTEXT",
      "HISTORY_BUFFERS_UNAVAILABLE",
      "OUTSIDE_CLEANUP_CONTEXT",
    ]);
  });
});
