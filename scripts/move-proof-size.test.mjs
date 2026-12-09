import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isProductionPath, isTestPath } from "./move-proof.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const importsOf = (source) => [...source.matchAll(/from\s+"(\.\/[^"]+)"/g)].map((m) => m[1]);

test("the dependency check imports no rule of the proof", () => {
  for (const name of ["arch-check.mjs", "arch-spread.mjs", "arch-map.mjs"]) {
    const imports = importsOf(read(name));
    assert.ok(
      imports.includes("./move-proof-paths.mjs"),
      `${name} must import ./move-proof-paths.mjs`,
    );
    assert.ok(!imports.includes("./move-proof.mjs"), `${name} must not import ./move-proof.mjs`);
  }
});

test("the path helpers are one function not a copy", async () => {
  const paths = await import("./move-proof-paths.mjs").catch(() => null);
  assert.equal(paths?.isProductionPath, isProductionPath);
  assert.equal(paths?.isTestPath, isTestPath);
});
