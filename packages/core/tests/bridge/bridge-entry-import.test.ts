/**
 * The bridge entry imports the modules that define its helpers, not a public entry, so its
 * build ships one copy of `bridge/wasm-bridge.ts` and `bridge/wasm-errors.ts`.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const entrySource = fileURLToPath(new URL("../../src/bridge/index.ts", import.meta.url));

it("the bridge entry source imports no internal specifier", () => {
  const source = readFileSync(entrySource, "utf8");
  const specifiers = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  expect(specifiers.filter((spec) => spec?.includes("internal"))).toEqual([]);
  expect(specifiers).toContain("./wasm-bridge.js");
  expect(specifiers).toContain("./wasm-errors.js");
});
