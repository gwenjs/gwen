import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const INTEGRATION = "@gwenjs/integration";
const ALLOWED = [
  "@gwenjs/app",
  "@gwenjs/camera-core",
  "@gwenjs/kit",
  "@gwenjs/math",
  "@gwenjs/physics2d",
  "@gwenjs/physics3d",
  "@gwenjs/physics3d-fracture",
  "@gwenjs/renderer-core",
  "@gwenjs/schema",
  "@gwenjs/vite",
];
const SEVENTH = "@gwenjs/docs-check";
const FIXTURE_UNITS = [INTEGRATION, ...ALLOWED, SEVENTH];

function readText(rel) {
  const file = join(root, rel);
  assert.equal(existsSync(file), true, `${rel} is missing`);
  return readFileSync(file, "utf8");
}

function readJson(rel) {
  return JSON.parse(readText(rel));
}

// A git hook exports GIT_DIR and friends: the fixture git must use `cwd`.
function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: cleanEnv() });
  assert.equal(result.status, 0, result.stderr);
}

/**
 * Runs the real checker CLI on a git fixture. The fixture holds a package.json named for each of
 * the eight units: a unit without one is skipped by the checker and its imports go unseen.
 * @param {Record<string, string>} sources file path -> text
 */
function check(sources) {
  const dir = mkdtempSync(join(tmpdir(), "arch-integration-"));
  try {
    const repo = join(dir, "repo");
    const files = { ...sources };
    for (const name of FIXTURE_UNITS) {
      files[`packages/${name.slice("@gwenjs/".length)}/package.json`] = JSON.stringify({ name });
    }
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, rel)), { recursive: true });
      writeFileSync(join(repo, rel), text);
    }
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["add", "-A"]);
    const baseline = join(dir, "baseline.json");
    writeFileSync(baseline, JSON.stringify({ entries: [] }));
    const result = spawnSync(
      process.execPath,
      [
        join(root, "scripts/arch-check.mjs"),
        "--map",
        join(root, "architecture/map.json"),
        "--baseline",
        baseline,
        "--root",
        repo,
      ],
      { encoding: "utf8", env: cleanEnv() },
    );
    return { code: result.status, stdout: result.stdout, stderr: result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const importAll = (names) => `${names.map((name) => `import "${name}";`).join("\n")}\n`;
const FILE = "packages/integration/tests/a.test.ts";

test("the alloc config exposes gc", () => {
  const text = readText("packages/integration/vitest.alloc.config.ts");
  assert.match(text, /execArgv:\s*\[[^\]]*"--expose-gc"[^\]]*\]/);
  assert.match(text, /"--max-semi-space-size=64"/);
  assert.match(text, /include:\s*\[[^\]]*"bench\/alloc\/\*\*\/\*\.gate\.ts"[^\]]*\]/);
  const gate = readText("packages/integration/bench/alloc/smoke.gate.ts");
  assert.match(gate, /typeof gc\)\.toBe\("function"\)/);
});

test("the map names the integration unit and no other rule allows it", () => {
  const map = readJson("architecture/map.json");
  const unit = map.units.find((row) => row.id === INTEGRATION);
  assert.deepEqual(unit, {
    id: INTEGRATION,
    kind: "package",
    path: "packages/integration",
    role: "tooling",
  });
  const own = map.rules.filter((rule) => rule.id === "edge:@gwenjs/integration");
  assert.equal(own.length, 1);
  assert.equal(own[0].kind, "edge");
  assert.equal(own[0].from, INTEGRATION);
  assert.deepEqual([...own[0].allow].sort(), ALLOWED);
  assert.equal(own[0].record, "0008");
  assert.equal(typeof own[0].fix, "string");
  assert.notEqual(own[0].fix, "");
  for (const rule of map.rules) {
    if (rule.id === "edge:@gwenjs/integration") continue;
    assert.equal((rule.allow ?? []).includes(INTEGRATION), false, `${rule.id} allows it`);
    assert.notEqual(rule.from, INTEGRATION, `${rule.id} is a rule of the unit`);
    assert.notEqual(rule.specifier, INTEGRATION, `${rule.id} names it`);
  }
});

test("a physics2d import of the integration package fails", () => {
  const run = check({ "packages/physics2d/src/a.ts": importAll([INTEGRATION]) });
  assert.equal(run.code, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /^edge:@gwenjs\/physics2d$/m);
  assert.match(run.stdout, /^@gwenjs\/integration$/m);
});

test("the integration unit may import its six allowed units", () => {
  const ok = check({ [FILE]: importAll(ALLOWED) });
  assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  assert.equal(ok.stdout, "arch-check: ok\n");
  // Control: the same fixture plus one disallowed import fails on the unit's own rule.
  const control = check({ [FILE]: importAll([...ALLOWED, SEVENTH]) });
  assert.equal(control.code, 1, control.stdout + control.stderr);
  assert.match(control.stdout, /^edge:@gwenjs\/integration$/m);
});

test("a seventh unit and a relative import out fail", () => {
  const seventh = check({ [FILE]: importAll([SEVENTH]) });
  assert.equal(seventh.code, 1, seventh.stdout + seventh.stderr);
  assert.match(seventh.stdout, /^edge:@gwenjs\/integration$/m);
  assert.match(seventh.stdout, /^@gwenjs\/docs-check$/m);
  const relative = check({
    [FILE]: 'import "../../physics2d/src/a";\n',
    "packages/physics2d/src/a.ts": "export const a = 1;\n",
  });
  assert.equal(relative.code, 1, relative.stdout + relative.stderr);
  assert.match(relative.stdout, /^relative-import$/m);
  assert.match(relative.stdout, /^packages\/integration\/tests\/a\.test\.ts:1$/m);
});

test("root test:wasm and test:alloc chain the integration package", () => {
  const scripts = readJson("package.json").scripts;
  const wasm = "pnpm --filter @gwenjs/integration test:wasm";
  const steps = scripts["test:wasm"].split(" && ");
  const at = steps.indexOf(wasm);
  assert.notEqual(at, -1, scripts["test:wasm"]);
  assert.equal(steps[at - 1], "pnpm --filter @gwenjs/physics3d test:wasm");
  assert.equal(steps[at + 1], "pnpm --filter @gwenjs/vite test:bundle");
  assert.equal(
    scripts["test:alloc"],
    "pnpm --filter @gwenjs/core test:alloc && pnpm --filter @gwenjs/integration test:alloc && pnpm --filter @gwenjs/physics2d test:alloc && pnpm --filter @gwenjs/physics3d test:alloc",
  );
});

test("the integration manifest and tsconfig follow the contract", () => {
  const pkg = readJson("packages/integration/package.json");
  assert.equal(pkg.name, INTEGRATION);
  assert.equal(pkg.private, true);
  assert.equal(Object.hasOwn(pkg, "exports"), false);
  assert.deepEqual(pkg.scripts, {
    build: "tsc -p tsconfig.json --noEmit",
    test: "vitest run --config vitest.config.ts",
    "test:wasm": "vitest run --config vitest.wasm.config.ts",
    "test:alloc": "vitest run --config vitest.alloc.config.ts",
  });
  assert.deepEqual(pkg.devDependencies, {
    "@gwenjs/app": "workspace:*",
    "@gwenjs/camera-core": "workspace:*",
    "@gwenjs/core": "workspace:*",
    "@gwenjs/kit": "workspace:*",
    "@gwenjs/math": "workspace:*",
    "@gwenjs/physics2d": "workspace:*",
    "@gwenjs/physics3d": "workspace:*",
    "@gwenjs/physics3d-fracture": "workspace:*",
    "@gwenjs/plugin-conformance": "workspace:*",
    "@gwenjs/renderer-core": "workspace:*",
    "@gwenjs/schema": "workspace:*",
    "@gwenjs/vite": "workspace:*",
    "@types/node": "^25.6.0",
    typescript: "^6.0.2",
    vite: "^8.4.4",
    vitest: "^4.1.2",
  });
  const tsconfig = readJson("packages/integration/tsconfig.json");
  assert.equal(tsconfig.extends, "../../tsconfig.base.json");
  assert.deepEqual(tsconfig.compilerOptions.types, ["node"]);
  assert.deepEqual(tsconfig.include, ["tests/**/*.ts", "bench/**/*.ts"]);
  assert.deepEqual(tsconfig.exclude, ["tests/fixtures"]);
  const wasm = readText("packages/integration/vitest.wasm.config.ts");
  for (const name of ["dev", "prod", "gc"]) assert.match(wasm, new RegExp(`name: "${name}"`));
  assert.match(wasm, /execArgv:\s*\[[^\]]*"--expose-gc"[^\]]*\]/);
});
