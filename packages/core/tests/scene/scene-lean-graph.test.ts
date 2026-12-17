/** @file The lean one-scene module must not reach the scene queue: a walk of the relative imports. */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const runtime = fileURLToPath(new URL("../../src/scene/runtime/", import.meta.url));
const heavy = ["scene-instances.ts", "scene-navigator.ts"];

/** A relative import or re-export that stays in the emitted code: not `import type`. */
const IMPORT =
  /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;]*?from\s*["'](\.[^"']+)["']|(?:^|\n)\s*import\s*["'](\.[^"']+)["']|\bimport\(\s*["'](\.[^"']+)["']\s*\)/g;

/** The `.ts` file a relative specifier of `from` names, or `undefined` when none exists. */
function resolveImport(from: string, specifier: string): string | undefined {
  const base = path.resolve(path.dirname(from), specifier.replace(/\.js$/, ""));
  return [`${base}.ts`, path.join(base, "index.ts")].find((file) => existsSync(file));
}

/** Every file reached from `entry` through relative imports, `entry` itself included. */
function reach(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, "utf8").matchAll(IMPORT)) {
      const target = resolveImport(file, match[1] ?? match[2] ?? match[3] ?? "");
      if (target !== undefined) queue.push(target);
    }
  }
  return seen;
}

const heavyOf = (entry: string): string[] =>
  heavy.filter((name) => reach(entry).has(path.join(runtime, name)));

describe("scene lean module import graph", () => {
  it("the lean module does not reach scene-instances", () => {
    const lean = path.join(runtime, "scene-start-lean.ts");
    const setup = path.join(runtime, "scene-setup.ts");

    expect({
      leanExists: existsSync(lean),
      leanReaches: existsSync(lean) ? heavyOf(lean) : ["no lean module"],
      setupReaches: heavyOf(setup),
    }).toEqual({
      leanExists: true,
      leanReaches: [],
      setupReaches: heavy,
    });
  });
});
