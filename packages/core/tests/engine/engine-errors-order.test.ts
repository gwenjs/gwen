/**
 * Two orders were tuned on purpose and nothing else fails when they move.
 * `970087ffe`: `engine-errors.ts` re-exports the transform errors first, which cuts the
 * `hello-light` gzip size. `2e95f133e`: `errors.table.json` lists `HISTORY_BUFFERS_UNAVAILABLE`
 * right after `OUTSIDE_LAYOUT_CONTEXT`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file: string): string => readFileSync(path.join(coreRoot, file), "utf8");

describe("tuned orders", () => {
  it("engine-errors re-exports keep their tuned order", () => {
    const specifiers = [
      ...read("src/engine/engine-errors.ts").matchAll(
        /^\} from "(.+)";$|^export .* from "(.+)";$/gm,
      ),
    ];
    expect(specifiers.map((found) => found[1] ?? found[2])).toEqual([
      "../errors.generated.js",
      ...["transform", "transform", "plugin", "plugin", "wasm", "wasm", "component"].map(
        (name) => `../core/error-classes/${name}`,
      ),
      ...["engine-state", "engine-state", "actor", "hooks", "scene-router"].map(
        (name) => `../core/error-classes/${name}`,
      ),
    ]);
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
