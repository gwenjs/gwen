import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Part of #1150, second step. The edge and relative rows `test-deps` kept leave
// architecture/baseline.json because the tests move to a unit allowed to import what they use.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));
const has = (rel) => existsSync(join(root, rel));

function gitEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  return env;
}

// The base commit is pinned as constants: CI has no history to read it from. The rows, the
// fixture listings, the test titles and the allow lists below are the base ca95bc653 as it was.
const BASE_ROW_COUNT = 122;

/** The 36 rows (30 edge, 6 relative) this line removes from the base baseline: rule|file|from|to. */
const MOVED_ROWS = [
  "edge:@gwenjs/core|packages/core/tests/types/hook-names.test-d.ts|@gwenjs/core|@gwenjs/camera-core",
  "edge:@gwenjs/core|packages/core/tests/types/plugin-requires.test-d.ts|@gwenjs/core|@gwenjs/camera-core",
  "edge:@gwenjs/physics2d|packages/physics2d/tests/module.test.ts|@gwenjs/physics2d|@gwenjs/app",
  "edge:@gwenjs/physics3d|packages/physics3d/tests/module-export.test.ts|@gwenjs/physics3d|@gwenjs/app",
  "edge:@gwenjs/physics3d|packages/physics3d/tests/types-compat/compat.test-d.ts|@gwenjs/physics3d|@gwenjs/physics2d",
  "edge:@gwenjs/schema|packages/schema/tests/math-error-parity.test.ts|@gwenjs/schema|@gwenjs/math",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/app-physics2d-uses-3d/src/probe.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/app-physics2d/src/ball.ts|@gwenjs/vite|@gwenjs/physics2d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/app-physics3d/src/ground.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/declared-2d-in-2d/input.ts|@gwenjs/vite|@gwenjs/physics2d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/declared-2d-in-2d/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/dynamic-import-3d/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/dynamic-import-template/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/dynamic-import-variable/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/inline-type-specifiers/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/light-imports-2d/input.ts|@gwenjs/vite|@gwenjs/physics2d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/mixed-specifiers/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/other-package/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/prefix-package/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/prefix-package/input.ts|@gwenjs/vite|@gwenjs/physics3d-fracture",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/reexport-3d/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/reexport-named-3d/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/side-effect-import/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/side-effect-reexport/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/subpath-import/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/type-import-3d-in-2d/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/type-reexport/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/undeclared-2d-in-2d/input.ts|@gwenjs/vite|@gwenjs/physics2d",
  "edge:@gwenjs/vite|packages/vite/tests/fixtures/variant-guard/value-import-3d-in-2d/input.ts|@gwenjs/vite|@gwenjs/physics3d",
  "edge:@gwenjs/vite|packages/vite/tests/typed-names.test.ts|@gwenjs/vite|@gwenjs/physics2d",
  "relative-import|packages/docs-check/tests/docs-conformance.test.ts|@gwenjs/docs-check|@gwenjs/plugin-conformance",
  "relative-import|packages/docs-check/tests/docs-source-transforms.test.ts|@gwenjs/docs-check|@gwenjs/vite",
  "relative-import|packages/physics2d/bench/frame-loop.bench.ts|@gwenjs/physics2d|@gwenjs/core",
  "relative-import|packages/physics2d/tests/module.test.ts|@gwenjs/physics2d|@gwenjs/app",
  "relative-import|packages/physics3d/tests/module-export.test.ts|@gwenjs/physics3d|@gwenjs/app",
  "relative-import|packages/vite/tests/transform-pipeline/kit-transform.test.ts|@gwenjs/vite|@gwenjs/docs-check",
];

/** The 23 rows this line (core-layers-2) removes after the 36 moved ones: every `layers:@gwenjs/core` row of the
 * base (A10) and the 4 `forbidden-name:GwenEngine` rows of files that no longer name the engine. */
const LAYER_ROWS_REMOVED = [
  "layers:@gwenjs/core|packages/core/src/actor/runtime/define-actor.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/actor/runtime/define-layout.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/actor/runtime/use-actor.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/actor/runtime/use-layout.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/context/scope.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/engine/context.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/engine/engine-collaborators.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/engine/engine-local.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/engine/engine-loop.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/engine/fixed-display.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/engine/service-change.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/engine/types/error-bus.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/hooks/scoped-hookable.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/scene/index.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/scene/runtime/define-scene.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/scene/runtime/scene-context.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/scene/runtime/system-handle.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/system/runtime/define-system.ts|@gwenjs/core|@gwenjs/core",
  "layers:@gwenjs/core|packages/core/src/utils/string-pool.ts|@gwenjs/core|@gwenjs/core",
  "forbidden-name:GwenEngine|packages/core/src/context/scope.ts|@gwenjs/core|@gwenjs/core",
  "forbidden-name:GwenEngine|packages/core/src/engine/context.ts|@gwenjs/core|@gwenjs/core",
  "forbidden-name:GwenEngine|packages/core/src/hmr/installs.ts|@gwenjs/core|@gwenjs/core",
  "forbidden-name:GwenEngine|packages/core/src/utils/string-pool.ts|@gwenjs/core|@gwenjs/core",
];

/** sha256 of the 63 rows left (same key, base order): the 86 base rows after the move, minus LAYER_ROWS_REMOVED. */
const KEPT_ROWS_DIGEST = "a12d84b29580b097951dbd5f96d279cb0feb204904cb335ec3a7b95874deeb9f";

/** The base allow lists of the three rules the map extends. */
const BASE_ALLOW = {
  "edge:@gwenjs/integration": [
    "@gwenjs/camera-core",
    "@gwenjs/physics2d",
    "@gwenjs/physics3d",
    "@gwenjs/renderer-core",
    "@gwenjs/schema",
  ],
  "edge:@gwenjs/plugin-conformance": [
    "@gwenjs/app",
    "@gwenjs/camera-core",
    "@gwenjs/kit",
    "@gwenjs/physics-core",
    "@gwenjs/physics2d",
    "@gwenjs/physics3d",
    "@gwenjs/renderer-core",
    "@gwenjs/schema",
  ],
  "edge:@gwenjs/docs-check": ["@gwenjs/kit", "@gwenjs/schema"],
};
const BASE_CORE_FIXTURES = ["packages/plugin-conformance/tests/fixtures"];

/** sha256 of the JSON of every other rule of the committed map, the core fixtures list emptied. The base map differs only in the core layers rule: its `entries` layer lists five more files (A1 of core-layers-2). */
const BASE_OTHER_RULES_DIGEST = "c18e43ce1ed7c32cf49e0f474e83f3a1b80da4eb58d699f1ddd90d38e317735a";

/** The files each fixture directory held in vite, relative to packages/vite/tests/fixtures/<name>. */
const BASE_FIXTURE_FILES = {
  "variant-guard": [
    "declared-2d-in-2d/error.json",
    "declared-2d-in-2d/input.ts",
    "dynamic-import-3d/error.json",
    "dynamic-import-3d/input.ts",
    "dynamic-import-template/error.json",
    "dynamic-import-template/input.ts",
    "dynamic-import-variable/error.json",
    "dynamic-import-variable/input.ts",
    "import-equals-require/error.json",
    "import-equals-require/input.ts",
    "inline-type-specifiers/error.json",
    "inline-type-specifiers/input.ts",
    "light-imports-2d/error.json",
    "light-imports-2d/input.ts",
    "mixed-specifiers/error.json",
    "mixed-specifiers/input.ts",
    "other-package/error.json",
    "other-package/input.ts",
    "prefix-package/error.json",
    "prefix-package/input.ts",
    "reexport-3d/error.json",
    "reexport-3d/input.ts",
    "reexport-named-3d/error.json",
    "reexport-named-3d/input.ts",
    "side-effect-import/error.json",
    "side-effect-import/input.ts",
    "side-effect-reexport/error.json",
    "side-effect-reexport/input.ts",
    "subpath-import/error.json",
    "subpath-import/input.ts",
    "type-import-3d-in-2d/error.json",
    "type-import-3d-in-2d/input.ts",
    "type-reexport/error.json",
    "type-reexport/input.ts",
    "undeclared-2d-in-2d/error.json",
    "undeclared-2d-in-2d/input.ts",
    "value-import-3d-in-2d/error.json",
    "value-import-3d-in-2d/input.ts",
  ],
  "app-physics2d": [
    "gwen.config.ts",
    "index.html",
    "package.json",
    "src/ball.ts",
    "src/scenes/main.ts",
  ],
  "app-physics2d-uses-3d": [
    "gwen.config.ts",
    "index.html",
    "package.json",
    "src/probe.ts",
    "src/scenes/main.ts",
  ],
  "app-physics3d": [
    "gwen.config.ts",
    "index.html",
    "package.json",
    "src/ground.ts",
    "src/scenes/main.ts",
  ],
  "typed-names": [
    "gwen.config.ts",
    "package.json",
    "src/hooks.ts",
    "src/nav-types.ts",
    "src/negative.ts",
    "src/plugins/audio.ts",
    "src/plugins/nav.ts",
    "src/reserved.ts",
    "src/scenes/_helpers.ts",
    "src/scenes/game.ts",
    "src/scenes/menu.ts",
    "src/use.ts",
    "src/wasm-use.ts",
    "tsconfig.json",
  ],
};

/** The test titles of each moved file in the base. */
const BASE_TITLES = {
  "packages/vite/tests/typed-names.test.ts": [
    "the typed-names fixture reports exactly the five negative diagnostics",
    "removing the scene registry drops the scene diagnostics",
    "an empty-registry project compiles defineScene with any name",
    "a project with no loadWasmModule call still compiles against @gwenjs/core",
  ],
  "packages/physics3d/tests/module-export.test.ts": [
    "D13 module export: import('@gwenjs/physics3d/module') resolves",
    "setup declares Physics3DPlugin with JSON-serializable options",
    "the declared export exists on the package entry",
    "the module hands the app a vite plugin named gwen:physics3d that has no transform hook",
    "the module setup registers the plugin, auto-imports and vite plugin only",
  ],
  "packages/physics3d/tests/types-compat/compat.test-d.ts": [
    "a 2D static body options value fits StaticBodyOptions3D",
    "a 2D box collider options value fits BoxColliderOptions3D",
    "dynamic and box handles extend the static and collider handles",
  ],
  "packages/schema/tests/math-error-parity.test.ts": [
    "MathError renders the same message as GwenError for the same code, composable and hint",
    "new MathError(code, what) matches renderGwenMessage with empty options",
  ],
  "packages/docs-check/tests/docs-conformance.test.ts": [
    "the EN and FR pages exist and are in both sidebars",
    "each page shows a caller job whose workflow file exists and documents every workflow input and the secret",
    "each page lists the files a plugin repository adds",
    "each page names every static check and every runtime check",
    "each page lists every row describePluginConformance registers",
    "each page lists every framework entry, the test-only entries and the forbidden packages a plugin import is judged by",
    "each page links every ConformanceErrorCodes value to an anchor that exists in both errors pages, and names no other code",
    "each page holds at least two ts check fences that compile and use describePluginConformance",
    "the FR page keeps the section ids, the table rows and the fences of the EN page",
    "CONTRIBUTING rule 4 points at the conformance guide",
    "the package profile skips exactly the checks of checkPluginRules",
  ],
  "packages/physics2d/tests/module.test.ts": [
    "the module setup registers the plugin, auto-imports and vite plugin only",
    "validate reports a bad layer bit as physics2d.layers.player",
    "null layers pass setupModules",
    "setup declares Physics2DPlugin with JSON-serializable options",
    "the declared export exists on the package entry",
    "module defaults are the plugin defaults",
    "the module defaults carry no gravity key, so pixelsPerMeter decides the gravity",
    "a declared physics2d option set holds pixelsPerMeter and no static gravity",
    "validate reports a bad pixelsPerMeter as physics2d.pixelsPerMeter",
  ],
};

const key = (row) => `${row.rule}|${row.file}|${row.from}|${row.to}`;
const digestOf = (keys) => createHash("sha256").update(keys.join("\n")).digest("hex");

const titlesOf = (text) =>
  [...text.matchAll(/\b(?:it|test)\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);

function specifiers(text) {
  const units = new Set();
  for (const m of text.matchAll(/["'`](@gwenjs\/[a-z0-9-]+)(?:\/[^"'`]*)?["'`]/g)) units.add(m[1]);
  return units;
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(rel));
    else out.push(rel);
  }
  return out;
}

test("baseline keeps 86 rows, no moved file", () => {
  assert.equal(MOVED_ROWS.length, 36, "36 rows move");
  assert.equal(MOVED_ROWS.filter((row) => row.startsWith("edge:")).length, 30);
  assert.equal(MOVED_ROWS.filter((row) => row.startsWith("relative-import|")).length, 6);
  assert.equal(BASE_ROW_COUNT - MOVED_ROWS.length, 86, "the base holds 122 rows");
  assert.equal(LAYER_ROWS_REMOVED.length, 23, "23 more rows leave with core-layers-2");
  assert.equal(
    LAYER_ROWS_REMOVED.filter((row) => row.startsWith("layers:@gwenjs/core|")).length,
    19,
    "every layers row of the base",
  );
  assert.equal(
    LAYER_ROWS_REMOVED.filter((row) => row.startsWith("forbidden-name:GwenEngine|")).length,
    4,
    "four forbidden-name rows",
  );
  const head = readJson("architecture/baseline.json").entries;
  assert.equal(head.length, 63);
  const gone = new Set([...MOVED_ROWS, ...LAYER_ROWS_REMOVED]);
  assert.deepEqual(
    head.map(key).filter((k) => gone.has(k)),
    [],
    "moved rows left in the baseline",
  );
  assert.equal(head.filter((row) => row.rule === "layers:@gwenjs/core").length, 0, "no layers row");
  assert.equal(digestOf(head.map(key)), KEPT_ROWS_DIGEST, "the other 63 rows are untouched");
  assert.deepEqual(
    head.filter((row) => row.rule.startsWith("edge:")),
    [],
    "no edge row",
  );
  for (const row of head.filter((item) => item.rule === "relative-import")) {
    assert.match(row.file, /^packages\/physics3d\/tests\//, "relative rows are physics3d tests");
  }
});

test("arch-check passes without the 36 rows", () => {
  const head = readJson("architecture/baseline.json");
  const gone = new Set(MOVED_ROWS);
  const dir = mkdtempSync(join(tmpdir(), "ci-test-deps-2-"));
  try {
    const file = join(dir, "baseline.json");
    writeFileSync(
      file,
      JSON.stringify({ ...head, entries: head.entries.filter((r) => !gone.has(key(r))) }),
    );
    const run = spawnSync(
      process.execPath,
      [
        "scripts/arch-check.mjs",
        "--map",
        "architecture/map.json",
        "--baseline",
        file,
        "--root",
        ".",
      ],
      { cwd: root, env: gitEnv(), encoding: "utf8" },
    );
    const output = `${run.stdout}${run.stderr}`;
    assert.equal(run.status, 0, output);
    for (const row of MOVED_ROWS) {
      const file = row.split("|")[1];
      assert.equal(output.includes(file), false, `${file} is named in the output`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("moved files sit at destination", () => {
  const integration = "packages/integration/tests";
  // Fixtures move with their files.
  for (const name of [
    "variant-guard",
    "app-physics2d",
    "app-physics2d-uses-3d",
    "app-physics3d",
    "typed-names",
  ]) {
    const files = BASE_FIXTURE_FILES[name].map(
      (file) => `packages/vite/tests/fixtures/${name}/${file}`,
    );
    assert.ok(files.length > 0, name);
    for (const file of files) {
      assert.equal(has(file), false, `${file} is gone from vite`);
      const to = file.replace("packages/vite/tests/fixtures/", `${integration}/fixtures/`);
      assert.equal(has(to), true, `${to} exists`);
    }
  }
  const whole = [
    ["packages/vite/tests/typed-names.test.ts", `${integration}/typed-names.test.ts`],
    [
      "packages/physics3d/tests/module-export.test.ts",
      `${integration}/physics3d-module-export.test.ts`,
    ],
    [
      "packages/physics3d/tests/types-compat/compat.test-d.ts",
      `${integration}/types/compat.test-d.ts`,
    ],
    ["packages/schema/tests/math-error-parity.test.ts", `${integration}/math-error-parity.test.ts`],
    [
      "packages/docs-check/tests/docs-conformance.test.ts",
      "packages/plugin-conformance/tests/docs-conformance.test.ts",
    ],
  ];
  for (const [from, to] of whole) {
    assert.equal(has(from), false, `${from} is gone`);
    assert.equal(has(to), true, `${to} exists`);
    const text = read(to);
    for (const title of BASE_TITLES[from]) assert.ok(text.includes(title), `${to}: it "${title}"`);
  }
  // physics2d: one `it` needs the plugin's own config and stays in physics2d.
  const stays = "module defaults are the plugin defaults";
  assert.equal(has("packages/physics2d/tests/module.test.ts"), false);
  const moved = read(`${integration}/physics2d-module.test.ts`);
  const kept = read("packages/physics2d/tests/module-defaults.test.ts");
  for (const title of BASE_TITLES["packages/physics2d/tests/module.test.ts"]) {
    const where = title === stays ? kept : moved;
    assert.ok(where.includes(title), `physics2d module: it "${title}"`);
  }
  assert.equal(moved.includes(stays), false);
  // kit-transform: the two documented-example cases leave vite for docs-check.
  const docs = read("packages/docs-check/tests/kit-transform-docs.test.ts");
  const vite = read("packages/vite/tests/transform-pipeline/kit-transform.test.ts");
  const fence = [
    "the documented example inlines aliased, namespaced and barrel imports and keeps shadowed and dynamic calls",
    "a test server leaves a fixture package from node_modules out of the dependency optimizer",
  ];
  for (const title of fence) {
    assert.ok(docs.includes(title), `docs-check: ${title}`);
    assert.equal(vite.includes(title), false, `vite: ${title}`);
  }
  assert.equal(/docs-check/.test(vite), false, "vite no longer reaches docs-check");
  assert.match(docs, /from "@gwenjs\/vite"/);
  // docs-source-transforms stays and takes ViteErrorCodes from the package.
  const source = read("packages/docs-check/tests/docs-source-transforms.test.ts");
  assert.match(source, /ViteErrorCodes[^;]*from "@gwenjs\/vite"/);
  assert.equal(source.includes("../../vite/"), false);
  // Camera blocks leave core and run in camera-core.
  const camera = "packages/camera-core/tests/types";
  const hooks = read(`${camera}/hook-names.test-d.ts`);
  assert.ok(hooks.includes('useHook("camera:activate"'));
  assert.match(hooks, /from "#gwen\/core"/);
  const requires = read(`${camera}/plugin-requires.test-d.ts`);
  assert.ok(requires.includes("gwen:tween, gwen:scene and camera-core are plugin names"));
  for (const file of ["hook-names", "plugin-requires"]) {
    const core = read(`packages/core/tests/types/${file}.test-d.ts`);
    assert.equal(core.includes("@gwenjs/camera-core"), false, `core ${file}`);
    assert.equal(core.includes("camera:activate"), false, `core ${file}`);
  }
  for (const file of ["module.test.ts", "module-export.test.ts"]) {
    assert.equal(
      has(`packages/physics${file === "module.test.ts" ? "2d" : "3d"}/tests/${file}`),
      false,
    );
  }
});

test("integration has test, config, shard", () => {
  const manifest = readJson("packages/integration/package.json");
  assert.equal(typeof manifest.scripts.test, "string");
  assert.match(manifest.scripts.test, /vitest run/);
  assert.equal(has("packages/integration/vitest.config.ts"), true);
  const run = spawnSync(process.execPath, ["scripts/ts-test-shards.mjs", "--all", "--count", "5"], {
    cwd: root,
    env: gitEnv(),
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const projects = JSON.parse(run.stdout).include.flatMap((entry) => entry.projects);
  assert.ok(projects.includes("@gwenjs/integration"), "the shard plan selects integration");
});

test("map adds the allow pairs", () => {
  const allow = (map, id) => map.rules.find((rule) => rule.id === id)?.allow ?? [];
  const after = readJson("architecture/map.json");
  const added = {
    "edge:@gwenjs/integration": ["app", "kit", "math", "vite", "physics3d-fracture"],
    "edge:@gwenjs/plugin-conformance": ["docs-check"],
    "edge:@gwenjs/docs-check": ["vite"],
  };
  for (const [id, names] of Object.entries(added)) {
    const want = [...new Set([...BASE_ALLOW[id], ...names.map((n) => `@gwenjs/${n}`)])].sort();
    assert.deepEqual([...allow(after, id)].sort(), want, id);
  }
  // Every other rule is untouched, except that the fixtures of integration may name core. The digest
  // is the one of the committed map: the only rule that differs from the base is the core layers rule,
  // whose `entries` layer lists five more files (A1 of core-layers-2: dev-install and the four entries).
  const coreRule = after.rules.find((rule) => rule.id === "core-dependency");
  assert.deepEqual(coreRule.fixtures, [
    "packages/integration/tests/fixtures",
    ...BASE_CORE_FIXTURES,
  ]);
  const others = after.rules
    .filter((rule) => !(rule.id in added))
    .map((rule) => (rule.id === "core-dependency" ? { ...rule, fixtures: [] } : rule));
  assert.equal(
    createHash("sha256").update(JSON.stringify(others)).digest("hex"),
    BASE_OTHER_RULES_DIGEST,
    "every other rule is the base rule",
  );
  // The moved files name these units: the allow list covers them, core only in fixtures.
  const integration = "packages/integration/tests";
  const pairs = [
    [[`${integration}/typed-names.test.ts`], ["app", "kit", "physics2d", "schema", "vite"], true],
    [[`${integration}/math-error-parity.test.ts`], ["math", "schema"], true],
    [
      walk(`${integration}/fixtures`).filter(
        (f) => f.endsWith(".ts") && !f.includes("/typed-names/"),
      ),
      ["physics2d", "physics3d", "physics3d-fracture"],
      false,
    ],
  ];
  for (const [files, want, exact] of pairs) {
    const seen = new Set();
    for (const file of files) for (const unit of specifiers(read(file))) seen.add(unit);
    const got = [...seen].map((unit) => unit.slice("@gwenjs/".length)).sort();
    if (exact) assert.deepEqual(got, [...want].sort(), files[0]);
    else for (const unit of want) assert.ok(got.includes(unit), `${unit} is named by the fixtures`);
    for (const unit of got) {
      if (unit === "core" && !exact) continue;
      assert.ok(allow(after, "edge:@gwenjs/integration").includes(`@gwenjs/${unit}`), unit);
    }
  }
  assert.ok(allow(after, "edge:@gwenjs/docs-check").includes("@gwenjs/vite"));
  assert.match(
    read("internals-docs/structure.md"),
    /`@gwenjs\/docs-check` `packages\/docs-check` tooling allows[^\n]*`@gwenjs\/vite`/,
  );
});

test("the bench imports core only from testing", () => {
  const bench = read("packages/physics2d/bench/frame-loop.bench.ts");
  const from = [...bench.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(
    from.filter((spec) => /core/.test(spec)),
    ["@gwenjs/core/testing"],
    "the only core import is @gwenjs/core/testing",
  );
  assert.equal(
    from.some((spec) => /^\.\.\/\.\.\//.test(spec)),
    false,
    "no import of another package by path",
  );
  const names = [
    "FRAME_LOOP_BOX_HALF",
    "FRAME_LOOP_MAX_ENTITIES",
    "measureFrameLoop",
    "FrameScene",
  ];
  for (const name of names) assert.ok(bench.includes(name), name);
  const entry = read("packages/core/src/testing.ts");
  for (const name of names) assert.ok(entry.includes(name), `testing.ts exports ${name}`);
  assert.equal(has("packages/core/bench/frame-loop-scene.ts"), false, "the scene left core/bench");
  assert.equal(has("packages/core/src/testing/frame-loop-scene.ts"), true);
  const snap = readJson("packages/core/public-api.snap.json")["./testing"];
  for (const name of ["FRAME_LOOP_BOX_HALF", "FRAME_LOOP_MAX_ENTITIES", "measureFrameLoop"]) {
    assert.ok(snap.values.includes(name), `snapshot value ${name}`);
  }
  assert.ok(snap.types.includes("FrameScene"), "snapshot type FrameScene");
  const resolve = read("packages/app/src/resolve.ts");
  assert.match(resolve, /resolveLoadedConfig/);
});

test("integration app fixtures are workspace packages", () => {
  const workspace = read("pnpm-workspace.yaml");
  assert.match(workspace, /^\s*-\s*'packages\/integration\/tests\/fixtures\/app-\*'\s*$/m);
  assert.match(workspace, /^\s*-\s*'packages\/vite\/tests\/fixtures\/app-\*'\s*$/m);
  const lock = read("pnpm-lock.yaml");
  for (const name of ["app-physics2d", "app-physics2d-uses-3d", "app-physics3d"]) {
    assert.ok(
      lock.includes(`\n  packages/integration/tests/fixtures/${name}:\n`),
      `${name} is an importer of the lockfile`,
    );
  }
  for (const name of ["app-hmr", "app-light", "app-ssr"]) {
    assert.ok(
      lock.includes(`\n  packages/vite/tests/fixtures/${name}:\n`),
      `vite ${name} stays an importer`,
    );
  }
});

test("the frame-loop scene defines nothing when core/testing is imported", () => {
  // Every real-engine test imports `@gwenjs/core/testing`. A component defined at import there
  // moved the physics2d allocation gate from 1.26 to 33.26 B per call (run 49040181933).
  const scene = read("packages/core/src/testing/frame-loop-scene.ts");
  const atImport = scene
    .split("\n")
    .filter((line) => /^(export )?(const|let|var)\s.*\bdefineComponent\(/.test(line));
  assert.deepEqual(atImport, [], "a component is defined at module level");
  assert.match(scene, /function defineSceneComponents\(/);
  assert.match(scene, /sceneComponents \?\?= defineSceneComponents\(\)/, "defined on first use");
});
