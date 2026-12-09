import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Reads one core file as text. The config is never imported: no vitest loader, no node_modules. */
function coreText(name) {
  const file = join(root, "packages", "core", name);
  assert.equal(existsSync(file), true, `core/${name} is missing`);
  return readFileSync(file, "utf8");
}

test("core wasm config lists only the dev and prod projects", () => {
  const text = coreText("vitest.wasm.config.ts");
  const names = [...text.matchAll(/\bname:\s*"([^"]*)"/g)].map((match) => match[1]);
  assert.deepEqual(names, ["dev", "prod"]);
  assert.equal(text.includes("--expose-gc"), false);
});

test("core wasm config names no integration-wasm gc path", () => {
  assert.equal(coreText("vitest.wasm.config.ts").includes("tests/integration-wasm/gc"), false);
});

test("core test tsconfig names no moved integration-wasm file", () => {
  const text = coreText("tsconfig.test.json");
  for (const moved of [
    "determinism.test.ts",
    "instance-provider",
    "shared-instance-state",
    "p154-contacts-and-sensors",
  ]) {
    assert.equal(text.includes(moved), false, `${moved} is still named`);
  }
  assert.match(text, /The three integration-wasm files/);
});
