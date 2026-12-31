/**
 * The guard that `gwenLibrary()` writes for `__GWEN_DEV__`, its source map, and its JSDoc.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import { parseSync } from "oxc-parser";
import { describe, expect, it } from "vitest";
import { buildKit, KIT, libraryPlugins } from "./library-support.js";
import { applyTransform, preparePipeline } from "./transform-pipeline/helpers.js";

/** `GWEN_DEV_GUARD` of the package builds of GWEN, the form `dev-strip.ts` reads. */
const GUARD =
  '(typeof __GWEN_DEV__ !== "undefined" ? __GWEN_DEV__ : (globalThis.process?.env?.NODE_ENV !== "production"))';

/** The transform hooks of `gwenLibrary()`, in their order. */
async function compile(code: string): Promise<string> {
  let current = code;
  for (const plugin of await libraryPlugins()) {
    await preparePipeline(plugin);
    const next = await applyTransform(plugin, current, "/kit/src/index.ts");
    if (next !== null) current = next.code;
  }
  return current;
}

/** The layout has no semicolon: the statement a unit writes after it must not call it. */
const source = (flag: string, short: string, head: string): string => `
import { defineLayout } from "@gwenjs/core/actor";

declare const __GWEN_DEV__: boolean;
export const Room = defineLayout(() => ({}))${head}
export const value = ${flag};
export const both = ${flag} && value;
if (${flag}) value;
export const hole = \`dev: \${${flag}}\`;
export const short = { ${short} };
export const chosen = typeof __GWEN_DEV__ !== "undefined" ? __GWEN_DEV__ : false;
export const chained = typeof __GWEN_DEV__ !== "undefined" && __GWEN_DEV__;
export const small = typeof __GWEN_DEV__ < "u" ? __GWEN_DEV__ : false;
export const kept = ["__GWEN_DEV__" /* __GWEN_DEV__ */, { __GWEN_DEV__: 1 }.__GWEN_DEV__];
export type Flag = typeof __GWEN_DEV__;
`;

describe("the dev flag in a kit", () => {
  it("each dev flag value gets the guard", async () => {
    const built = await compile(source("__GWEN_DEV__", "__GWEN_DEV__", ""));
    const named = `\n;${GUARD} && Object.assign(Room, { __layoutName__: "Room" });`;
    expect(built).toBe(source(GUARD, `__GWEN_DEV__: ${GUARD}`, named));
    expect(parseSync("index.ts", built).errors).toEqual([]);
  });

  it("the source map holds after the guard", { timeout: 60_000 }, async () => {
    const { code, map } = await buildKit({ entry: "src/mapped.ts", sourcemap: true });
    // The line holds an edit of a unit and a guard, then the token that is read.
    expect(code).toContain('defineActor("Bullet",');
    expect(code).toMatch(/typeof __GWEN_DEV__ !== "undefined"/);
    const place = (text: string): { line: number; column: number } => {
      const lines = text.slice(0, text.lastIndexOf("tailMark")).split("\n");
      return { line: lines.length, column: lines.at(-1)?.length ?? 0 };
    };
    const written = readFileSync(join(KIT, "src/mapped.ts"), "utf8");
    expect(map).not.toBeNull();
    if (map === null) return;
    const found = originalPositionFor(new TraceMap(map.toString()), place(code));
    expect({ line: found.line, column: found.column }).toEqual(place(written));
  });

  it("the package exports it", async () => {
    const entry: Readonly<Record<string, unknown>> = await import("../src/index.js");
    expect(typeof entry["gwenLibrary"]).toBe("function");
  });

  it("the doc warns against game plugins", () => {
    const file = fileURLToPath(new URL("../src/library.ts", import.meta.url));
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    const doc = /\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*export function gwenLibrary\b/.exec(text)?.[0];
    const prose = (doc ?? "").replaceAll(/\s*\n\s*\*\s?/g, " ");
    expect(prose).toMatch(/never publish a package with `gwen\(\)` nor `gwenVitePlugin\(\)`/i);
    expect(prose).toMatch(/`true` or `false` for `__GWEN_DEV__`/);
  });
});
