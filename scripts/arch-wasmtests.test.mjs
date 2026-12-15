import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const ROOT_WASM =
  "pnpm --filter @gwenjs/core test:wasm && pnpm --filter @gwenjs/physics2d test:wasm && pnpm --filter @gwenjs/physics3d test:wasm && pnpm --filter @gwenjs/integration test:wasm && pnpm --filter @gwenjs/vite test:bundle && pnpm examples:build && pnpm examples:test";

/** Reads one package file as text. The scanner job has no node_modules: no pnpm, no vitest. */
function configText(pkg, name) {
  const file = join(root, "packages", pkg, name);
  assert.equal(existsSync(file), true, `${pkg}/${name} is missing`);
  return readFileSync(file, "utf8");
}

/** The `key: [...]` array literal on one line of a config, or undefined. */
function arrayOf(text, key) {
  return new RegExp(`^\\s*${key}:\\s*\\[(.*)\\],?\\s*$`, "m").exec(text)?.[1];
}

test("the default physics test configs exclude tests/integration-wasm", () => {
  for (const pkg of ["physics2d", "physics3d"]) {
    const exclude = arrayOf(configText(pkg, "vitest.config.ts"), "exclude");
    assert.ok(exclude?.includes('"tests/integration-wasm/**"'), `${pkg} default exclude`);
    const wasm = configText(pkg, "vitest.wasm.config.ts");
    assert.ok(arrayOf(wasm, "include")?.includes('"tests/integration-wasm/**/*.test.{ts,js}"'), pkg);
    assert.equal(arrayOf(wasm, "exclude")?.includes("integration-wasm"), false, pkg);
    assert.equal(
      existsSync(join(root, "packages", pkg, "tests/integration-wasm/gravity.test.ts")),
      true,
      `${pkg} gravity test is missing`,
    );
  }
});

test("the Test WASM step runs on a physics2d or physics3d diff", () => {
  const lines = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8").split("\n");
  const physicsOut = lines.find((line) => line.includes("steps.select.outputs.physics"));
  assert.equal(physicsOut?.trim(), "physics: ${{ steps.select.outputs.physics }}");
  const diff = lines.find((line) => line.includes("packages/physics2d packages/physics3d"));
  assert.equal(
    diff?.trim(),
    'if [ -n "$(git diff --name-only "origin/$BASE...HEAD" -- packages/physics2d packages/physics3d)" ]; then',
  );
  const marked = lines.find((line) => line.includes('echo "physics=true"'));
  assert.equal(marked?.trim(), 'echo "physics=true" >> "$GITHUB_OUTPUT"');
  const wasmIf = lines.find((line) => line.includes("needs.ts-plan.outputs.core"));
  assert.equal(
    wasmIf?.trim(),
    "if: needs.ts-plan.outputs.full == 'true' || needs.ts-plan.outputs.core == 'true' || needs.ts-plan.outputs.physics == 'true' || needs.changes.outputs.rust == 'true'",
  );
});

test("root test:wasm runs both physics commands before the examples", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.scripts["test:wasm"], ROOT_WASM);
});
