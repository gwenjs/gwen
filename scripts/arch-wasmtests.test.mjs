import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const ROOT_WASM =
  "pnpm --filter @gwenjs/core test:wasm && pnpm --filter @gwenjs/physics2d test:wasm && pnpm --filter @gwenjs/physics3d test:wasm && pnpm --filter @gwenjs/vite test:bundle && pnpm examples:build && pnpm examples:test";

/** Default `vitest list` for one package. Proves what `pnpm test` collects. */
function listedTests(pkg) {
  const file = join(root, "packages", pkg, "tests/integration-wasm/gravity.test.ts");
  assert.equal(existsSync(file), true, `${pkg} gravity test is missing`);
  const result = spawnSync(
    "pnpm",
    ["exec", "vitest", "list", "--config", "vitest.config.ts", "--project", "prod"],
    { cwd: join(root, "packages", pkg), encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("the default physics test configs exclude tests/integration-wasm", () => {
  for (const pkg of ["physics2d", "physics3d"]) {
    const hit = listedTests(pkg)
      .split("\n")
      .find((line) => line.includes("integration-wasm"));
    assert.equal(hit, undefined, pkg);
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
