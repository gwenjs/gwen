import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const scriptPath = join(repoRoot, "scripts/wasm-types.mjs");
const oxfmtBin = join(repoRoot, "node_modules/.bin/oxfmt");
const tscBin = join(repoRoot, "node_modules/.bin/tsc");

const BUILDS = ["light", "physics2d", "physics3d"];
const OUTPUTS = {
  base: "packages/schema/src/wasm-exports.generated.ts",
  physics2d: "packages/physics2d/src/plugin/wasm-exports.generated.ts",
  physics3d: "packages/physics3d/src/plugin/wasm-exports.generated.ts",
};
const WRITE_LINE = "node scripts/wasm-types.mjs --write";

/** @type {string[]} */
const temps = [];

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// A glue member and its doc block, 4-space indent like the real d.ts.
const m = (sig, doc) => `    /**\n     * ${doc}\n     */\n    ${sig};\n`;

const LIGHT = [
  m("count_entities(): number", "Get count of live entities"),
  m("create_entity(): JsEntityId", "Create a new entity."),
  m("add_component(index: number, data: Uint8Array): boolean", "Add one component row."),
];
const OWN_2D = [m("physics2d_init(gx: number, max_entities: number): void", "Init 2D.")];
const OWN_3D = [
  m("physics3d_init(gx: number, gz: number, max_entities: number): void", "Init 3D."),
];
const ANCHOR = "    constructor(max_entities: number);";

/** @param {string[]} members glue members, already formatted */
const dts = (members) => `
/**
 * Main engine exported to JavaScript
 */
export class Engine {
    free(): void;
    [Symbol.dispose](): void;
${members.join("")}${ANCHOR}
}

/**
 * Entity handle returned to JavaScript.
 */
export class JsEntityId {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Generation counter.
     */
    readonly generation: number;
    readonly index: number;
}
export function gwen_abi_fingerprint(): number;
export type InitInput = number;
`;

/** @param {{ own2d?: string[], own3d?: string[] }} [own] */
function makeRoot(own = {}) {
  const root = mkdtempSync(join(tmpdir(), "wasm-types-"));
  temps.push(root);
  const bodies = {
    light: LIGHT,
    physics2d: [...LIGHT, ...(own.own2d ?? OWN_2D)],
    physics3d: [...LIGHT, ...(own.own3d ?? OWN_3D)],
  };
  for (const build of BUILDS) {
    mkdirSync(dirname(dtsPath(root, build)), { recursive: true });
    writeFileSync(dtsPath(root, build), dts(bodies[build]));
  }
  return root;
}

const dtsPath = (root, build) => join(root, "packages/core/wasm", build, "gwen_core.d.ts");

function appendMember(root, build, text) {
  const source = readFileSync(dtsPath(root, build), "utf8");
  writeFileSync(
    dtsPath(root, build),
    source.replace(ANCHOR, () => `${text}${ANCHOR}`),
  );
}

const run = (root, flag) =>
  spawnSync(process.execPath, [scriptPath, flag, "--root", root], { cwd: root, encoding: "utf8" });

function snapshot(root) {
  return Object.fromEntries(
    Object.values(OUTPUTS).map((rel) => [rel, readFileSync(join(root, rel), "utf8")]),
  );
}

function written(root) {
  const result = run(root, "--write");
  assert.equal(result.status, 0, `write failed: ${result.stderr}`);
  return snapshot(root);
}

/**
 * Typechecks one generated file of `root`, with `tsc` run from `root`. `--ignoreConfig`: a
 * `tsconfig.json` in `root` or in a parent folder, such as the temporary one, is not read.
 */
function compileAlone(root, rel) {
  const flags =
    "--ignoreConfig --noEmit --strict --skipLibCheck --target es2022 --module esnext --moduleResolution bundler";
  return spawnSync(tscBin, [...flags.split(" "), join(root, rel)], { cwd: root, encoding: "utf8" });
}

describe("wasm-types", () => {
  test("new physics3d export lands in its file only", () => {
    const root = makeRoot();
    const before = written(root);
    const added = m(
      "physics3d_new_thing(ratio: number, flags: Uint32Array): bigint | null",
      "A brand new export.",
    );
    appendMember(root, "physics3d", added);
    const result = run(root, "--write");
    assert.equal(result.status, 0, result.stderr);
    const after = snapshot(root);
    const file3d = after[OUTPUTS.physics3d];
    assert.match(
      file3d,
      /physics3d_new_thing\(ratio: number, flags: Uint32Array\): bigint \| null;/,
    );
    assert.match(file3d, /\* A brand new export\./);
    assert.equal(after[OUTPUTS.base], before[OUTPUTS.base]);
    assert.equal(after[OUTPUTS.physics2d], before[OUTPUTS.physics2d]);
  });

  test("common member goes to the base only", () => {
    const root = makeRoot();
    const shared = m("shared_new(x: number): void", "Present in every build.");
    for (const build of BUILDS) appendMember(root, build, shared);
    const after = written(root);
    assert.match(after[OUTPUTS.base], /shared_new\(x: number\): void;/);
    assert.doesNotMatch(after[OUTPUTS.physics2d], /shared_new/);
    assert.doesNotMatch(after[OUTPUTS.physics3d], /shared_new/);
  });

  test("build with no own member gives an empty interface", () => {
    const root = makeRoot({ own2d: [] });
    const after = written(root);
    const code = after[OUTPUTS.physics2d].replace(/^\/\/.*$/gm, "");
    assert.match(code, /export interface Physics2DWasmBridge \{\s*\}/);
    assert.doesNotMatch(code, /\(/);
  });

  test("second write is identical, no constructor or dispose", () => {
    const root = makeRoot();
    const first = written(root);
    const second = written(root);
    assert.deepEqual(second, first);
    for (const text of Object.values(first)) {
      assert.doesNotMatch(text, /constructor/);
      assert.doesNotMatch(text, /Symbol\.dispose/);
    }
    assert.match(first[OUTPUTS.base], /count_entities\(\): number;/);
  });

  test("unknown d.ts line fails and names it", () => {
    const root = makeRoot();
    appendMember(root, "physics3d", "    static create_odd(flag: boolean): Engine;\n");
    const result = run(root, "--write");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /static create_odd\(flag: boolean\): Engine;/);
    for (const rel of Object.values(OUTPUTS)) assert.equal(existsSync(join(root, rel)), false);
  });

  test("check on a stale file exits 1 and changes nothing", () => {
    const root = makeRoot();
    written(root);
    const file = join(root, OUTPUTS.physics2d);
    writeFileSync(file, readFileSync(file, "utf8").replace("physics2d_init", "physics2d_inix"));
    const before = snapshot(root);
    const result = run(root, "--check");
    assert.equal(result.status, 1);
    const expected = `${OUTPUTS.physics2d} is out of date: run "${WRITE_LINE}"`;
    assert.ok(result.stderr.includes(expected), result.stderr);
    assert.deepEqual(snapshot(root), before);
  });

  test("fresh check exits 0, writes nothing", () => {
    const root = makeRoot();
    written(root);
    const before = snapshot(root);
    const stamps = Object.values(OUTPUTS).map((rel) => statSync(join(root, rel)).mtimeMs);
    const result = run(root, "--check");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.deepEqual(snapshot(root), before);
    assert.deepEqual(
      Object.values(OUTPUTS).map((rel) => statSync(join(root, rel)).mtimeMs),
      stamps,
    );
  });

  test("missing d.ts fails and names its path", () => {
    const root = makeRoot();
    rmSync(dtsPath(root, "physics2d"));
    const result = run(root, "--write");
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes("packages/core/wasm/physics2d/gwen_core.d.ts"), result.stderr);
  });

  test("missing generated file fails", () => {
    const root = makeRoot();
    written(root);
    rmSync(join(root, OUTPUTS.physics3d));
    const result = run(root, "--check");
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(OUTPUTS.physics3d), result.stderr);
  });

  test("each output starts with the mark", () => {
    const source = readFileSync(join(repoRoot, "scripts/generated-files.mjs"), "utf8");
    const found = /const mark = \/(.+)\/;/.exec(source);
    assert.ok(found?.[1], "mark regex not found in generated-files.mjs");
    const mark = new RegExp(found[1]);
    const root = makeRoot();
    const after = written(root);
    for (const [rel, text] of Object.entries(after)) assert.match(text.split("\n")[0], mark, rel);
  });

  test("gitattributes marks the generated files", () => {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
    );
    const args = ["check-attr", "generated", "--", ...Object.values(OUTPUTS)];
    const result = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.trim().split("\n");
    assert.equal(lines.length, 3);
    for (const [index, rel] of Object.values(OUTPUTS).entries()) {
      assert.equal(lines[index], `${rel}: generated: set`);
    }
  });

  test("long signatures are stable under oxfmt", () => {
    const params = "first_parameter: number, second_parameter: number, third_parameter: number";
    const long = m(
      `physics3d_long_one(${params}, fourth_parameter: number): bigint`,
      "Over 100 chars.",
    );
    const root = makeRoot({ own3d: [...OWN_3D, long] });
    const after = written(root);
    assert.match(after[OUTPUTS.physics3d], /^\s+physics3d_long_one\($/m);
    for (const rel of Object.values(OUTPUTS)) {
      const args = ["--check", "-c", join(repoRoot, ".oxfmtrc.json"), join(root, rel)];
      const checked = spawnSync(oxfmtBin, args, { cwd: repoRoot, encoding: "utf8" });
      assert.equal(checked.status, 0, `${rel}: ${checked.stdout}${checked.stderr}`);
    }
    const result = run(root, "--check");
    assert.equal(result.status, 0, result.stderr);
  });

  test("glue class is declared and each file compiles alone", () => {
    const root = makeRoot();
    const after = written(root);
    const base = after[OUTPUTS.base];
    assert.match(base, /export interface JsEntityId \{/);
    assert.match(base, /readonly index: number;/);
    assert.match(base, /readonly generation: number;/);
    assert.match(base, /free\(\): void;/);
    for (const rel of Object.values(OUTPUTS)) {
      const compiled = compileAlone(root, rel);
      assert.equal(compiled.status, 0, `${rel}: ${compiled.stdout}${compiled.stderr}`);
    }
  });

  test("each generated file compiles alone beside a tsconfig.json", () => {
    const root = makeRoot();
    written(root);
    writeFileSync(join(root, "tsconfig.json"), "{}\n");
    for (const rel of Object.values(OUTPUTS)) {
      const compiled = compileAlone(root, rel);
      assert.equal(compiled.status, 0, `${rel}: ${compiled.stdout}${compiled.stderr}`);
    }
  });
});
