import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const GATES = {
  "physics2d-service.gate.ts": "physics2d",
  "physics2d-kinematic-sync.gate.ts": "physics2d",
  "physics3d-service.gate.ts": "physics3d",
};
const newPath = (name) => `packages/${GATES[name]}/bench/alloc/${name}`;
const oldPath = (name) => `packages/core/bench/alloc/${name}`;

// Limits and sampling constants of the base, read at the new paths.
const CONSTANTS = {
  "physics2d-service.gate.ts": {
    MAX_BYTES_PER_COMMAND: "16",
    MAX_BYTES_PER_GET_POSITION: "113",
    MAX_BYTES_PER_GET_VELOCITY: "89",
    CALLS: "400",
    REPEATS: "15",
    WARMUP_LOOPS: "10",
  },
  "physics2d-kinematic-sync.gate.ts": {
    MAX_BYTES_PER_BODY: "8",
    DT: "1 / 60",
    FRAMES: "12",
    REPEATS: "15",
    WARMUP_WINDOWS: "3",
    SMALL: "200",
    LARGE: "1000",
  },
  "physics3d-service.gate.ts": {
    MAX_BYTES_PER_COMMAND: "16",
    MAX_BYTES_PER_GET_VELOCITY: "425",
    MAX_BYTES_PER_GET_BODY_STATE: "834",
    MAX_BYTES_PER_GET_SENSOR_STATE: "105",
    MAX_BYTES_PER_STATE_THEN_KINEMATIC: "954",
    CALLS: "400",
    REPEATS: "15",
    WARMUP_LOOPS: "10",
  },
};

const ALLOC_SCRIPT = "vitest run --config vitest.alloc.config.ts";
const RUN_SETTINGS = [
  'define: { __GWEN_DEV__: "true" },',
  "resolve: { alias: gwenSourceAliases() },",
  "globals: true,",
  'environment: "node",',
  'pool: "forks",',
  "fileParallelism: false,",
  'execArgv: ["--expose-gc", "--max-semi-space-size=64"],',
  "testTimeout: 300_000,",
];

function readText(rel) {
  const file = join(root, rel);
  assert.equal(existsSync(file), true, `${rel} is missing`);
  return readFileSync(file, "utf8");
}

function readJson(rel) {
  return JSON.parse(readText(rel));
}

test("the three physics gates live in the package they guard", () => {
  for (const name of Object.keys(GATES)) {
    assert.equal(existsSync(join(root, newPath(name))), true, `${newPath(name)} is missing`);
    assert.equal(existsSync(join(root, oldPath(name))), false, `${oldPath(name)} still exists`);
  }
});

test("core bench holds no physics source import", () => {
  const dir = join(root, "packages/core/bench");
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".ts"),
  );
  assert.ok(files.length > 0, "core bench holds no source file");
  for (const file of files) {
    const text = readFileSync(join(dir, file), "utf8");
    assert.doesNotMatch(text, /physics[23]d\/src/, `packages/core/bench/${file}`);
  }
});

test("the nine limits and the sampling constants keep their values", () => {
  for (const [name, constants] of Object.entries(CONSTANTS)) {
    const text = readText(newPath(name));
    for (const [constant, value] of Object.entries(constants)) {
      assert.match(
        text,
        new RegExp(`^const ${constant} = ${value.replace(/[/]/g, "\\/")};$`, "m"),
        `${name} ${constant}`,
      );
    }
  }
  const limits = Object.values(CONSTANTS).flatMap((constants) =>
    Object.keys(constants).filter((constant) => constant.startsWith("MAX_BYTES_")),
  );
  assert.equal(limits.length, 9);
  // A partial velocity set is a command: it has no limit of its own.
  assert.doesNotMatch(
    readText(newPath("physics3d-service.gate.ts")),
    /MAX_BYTES_PER_PARTIAL_VELOCITY/,
  );
});

test("the physics alloc configs keep the run of core's", () => {
  const core = readText("packages/core/vitest.alloc.config.ts");
  for (const line of RUN_SETTINGS) assert.ok(core.includes(line), `core lost ${line}`);
  for (const pkg of ["physics2d", "physics3d"]) {
    const text = readText(`packages/${pkg}/vitest.alloc.config.ts`);
    for (const line of RUN_SETTINGS) assert.ok(text.includes(line), `${pkg} lacks ${line}`);
    assert.ok(text.includes('include: ["bench/alloc/**/*.gate.ts"],'), `${pkg} include`);
    assert.equal(text.includes("measure.test.ts"), false, `${pkg} copies core's measure test`);
  }
});

test("physics2d and physics3d define test:alloc like core", () => {
  assert.equal(readJson("packages/core/package.json").scripts["test:alloc"], ALLOC_SCRIPT);
  for (const pkg of ["physics2d", "physics3d"]) {
    assert.equal(readJson(`packages/${pkg}/package.json`).scripts["test:alloc"], ALLOC_SCRIPT, pkg);
  }
});

test("root test:alloc chains core, integration, physics2d and physics3d", () => {
  assert.equal(
    readJson("package.json").scripts["test:alloc"],
    [
      "pnpm --filter @gwenjs/core test:alloc",
      "pnpm --filter @gwenjs/integration test:alloc",
      "pnpm --filter @gwenjs/physics2d test:alloc",
      "pnpm --filter @gwenjs/physics3d test:alloc",
    ].join(" && "),
  );
});

test("the baseline holds no row for the three moved gates", () => {
  const text = readText("architecture/baseline.json");
  for (const name of Object.keys(GATES)) {
    assert.equal(text.includes(`packages/core/bench/alloc/${name}`), false, name);
  }
});
