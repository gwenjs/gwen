import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const checker = join(root, "scripts/arch-check.mjs");
const mapper = join(root, "scripts/arch-map.mjs");
const explainer = join(root, "scripts/arch-explain.mjs");
const CORE = "@gwenjs/core";
const RULE = "layers:@gwenjs/core";
const FIX = "import only the same or a lower layer";
const UP = "packages/core/src/utils/up.ts";
const OK = "arch-check: ok\n";
/** Mapper args of the committed-map test: the layer scan reads the index, not the tree. */
const COMMITTED_MAP_ARGS = ["--check", "--tracked"];
const ORPHAN = "packages/core/src/orphan/x.ts";
const NO_LAYER = /packages\/core\/src\/orphan\/x\.ts is in no layer/;

function gitEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv() });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}

function put(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, dirname(rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
}

function withDir(files, fn, tracked = false) {
  const dir = mkdtempSync(join(tmpdir(), "arch-layers-"));
  try {
    put(dir, files);
    if (tracked) {
      git(dir, ["init", "-b", "main"]);
      git(dir, ["add", "--", ...Object.keys(files)]);
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const LAYERS = [
  { name: "kernel", paths: ["utils/", "engine/engine-errors.ts"] },
  { name: "bridge", paths: ["bridge/"] },
  { name: "engine", paths: ["engine/"] },
  { name: "system", paths: ["system/"] },
  { name: "entries", paths: ["index.ts", "bridge/index.ts"] },
];

function layersRule(layers = LAYERS, extra = {}) {
  return { id: RULE, kind: "layers", unit: CORE, layers, record: "0009", fix: FIX, ...extra };
}

function edge(from) {
  return { id: `edge:${from}`, kind: "edge", from, allow: [], record: "0008", fix: "x" };
}

const UNITS = [
  { id: CORE, kind: "package", path: "packages/core", role: "core" },
  { id: "@gwenjs/kit", kind: "package", path: "packages/kit", role: "tooling" },
];

function mapOf(rules) {
  return { units: UNITS, rules };
}

const RULES = [edge(CORE), edge("@gwenjs/kit"), layersRule()];

const BASE = {
  "packages/core/package.json": `${JSON.stringify({ name: CORE })}\n`,
  "packages/kit/package.json": `${JSON.stringify({ name: "@gwenjs/kit" })}\n`,
  "packages/core/src/utils/a.ts": "export const a = 1;\n",
  "packages/core/src/engine/b.ts": "export const b = 1;\n",
  "packages/core/src/engine/c.ts":
    'import { b } from "./b.js";\nimport { a } from "../utils/a.js";\nexport const c = [a, b];\n',
  "packages/core/src/system/s.ts": 'import { c } from "../engine/c.js";\nexport const s = c;\n',
};

const UPWARD = 'import { b } from "../engine/b.js";\nexport const up = b;\n';

function arch(files, rules = RULES, entries = []) {
  return withDir(
    files,
    (dir) => {
      writeFileSync(join(dir, "map.json"), `${JSON.stringify(mapOf(rules))}\n`);
      writeFileSync(join(dir, "baseline.json"), `${JSON.stringify({ entries })}\n`);
      const args = ["--map", "map.json", "--baseline", "baseline.json", "--root", dir];
      return spawnSync(process.execPath, [checker, ...args], {
        cwd: dir,
        encoding: "utf8",
        env: gitEnv(),
      });
    },
    true,
  );
}

function entry(count, rule = RULE) {
  return { rule, file: UP, to: CORE, from: CORE, count };
}

test("an upward import inside the core fails with the rule, the line and the fix", () => {
  const result = arch({
    ...BASE,
    [UP]: `// up\n${UPWARD}`,
  });
  assert.equal(result.status, 1);
  const head = `${RULE}\n${UP}:2\n../engine/b.js\n${CORE}\n`;
  assert.equal(result.stdout.startsWith(head), true, result.stdout);
  assert.equal(result.stdout.endsWith(`\n${FIX}\n`), true, result.stdout);
});

test("no layers rule, unchanged source, same layer, downward, test file, outside src and other unit pass beside an upward control", () => {
  const cases = {
    "unchanged source": {},
    "same layer": { "packages/core/src/engine/same.ts": 'import { b } from "./b.js";\n' },
    downward: { "packages/core/src/system/down.ts": 'import { b } from "../engine/b.js";\n' },
    "test file": { "packages/core/src/utils/up.test.ts": UPWARD },
    "outside src": {
      "packages/core/tests/up.ts": 'import { b } from "../src/engine/b.js";\n',
      "packages/core/build.ts": 'import { b } from "./src/engine/b.js";\n',
    },
    "other unit": {
      "packages/kit/src/utils/k.ts": 'import { x } from "../engine/x.js";\n',
      "packages/kit/src/engine/x.ts": "export const x = 1;\n",
    },
  };
  for (const [name, extra] of Object.entries(cases)) {
    const quiet = arch({ ...BASE, ...extra });
    assert.equal(quiet.status, 0, `${name}: ${quiet.stdout}`);
    assert.equal(quiet.stdout, OK, name);
    const loud = arch({ ...BASE, ...extra, [UP]: UPWARD });
    assert.equal(loud.status, 1, `${name}: control`);
    assert.equal(loud.stdout.includes(`${UP}:1`), true, `${name}: control names the import`);
    for (const file of Object.keys(extra)) assert.equal(loud.stdout.includes(file), false, file);
  }
  const without = arch({ ...BASE, [UP]: UPWARD }, [edge(CORE), edge("@gwenjs/kit")]);
  assert.equal(without.status, 0, without.stdout);
  assert.equal(arch({ ...BASE, [UP]: UPWARD }).status, 1);
});

test("export from, import() and import type of a higher layer fail", () => {
  const forms = {
    "export from": 'export { b } from "../engine/b.js";\n',
    "import()": 'export const load = () => import("../engine/b.js");\n',
    "import type": 'import type { B } from "../engine/b.js";\nexport type T = B;\n',
  };
  for (const [name, text] of Object.entries(forms)) {
    const result = arch({ ...BASE, [UP]: text });
    assert.equal(result.status, 1, name);
    assert.equal(
      result.stdout.startsWith(`${RULE}\n${UP}:1\n../engine/b.js\n${CORE}\n`),
      true,
      `${name}: ${result.stdout}`,
    );
  }
});

test("a recorded upward import passes at its count and fails at count + 1, stale or unknown rule", () => {
  const once = { ...BASE, [UP]: UPWARD };
  const twice = { ...BASE, [UP]: `${UPWARD}export { b as again } from "../engine/b.js";\n` };
  const atCount = arch(once, RULES, [entry(1)]);
  assert.equal(atCount.status, 0, atCount.stdout);
  assert.equal(atCount.stdout, OK);
  const atTwo = arch(twice, RULES, [entry(2)]);
  assert.equal(atTwo.status, 0, atTwo.stdout);
  const over = arch(twice, RULES, [entry(1)]);
  assert.equal(over.status, 1);
  assert.equal(over.stdout.includes(`${UP}: count 2 found, 1 recorded`), true, over.stdout);
  const stale = arch({ ...BASE, [UP]: "export const up = 1;\n" }, RULES, [entry(1)]);
  assert.equal(stale.status, 1);
  assert.equal(
    stale.stdout.includes(`${UP}: no longer occurs: remove it from the baseline`),
    true,
    stale.stdout,
  );
  const unknown = arch(once, RULES, [entry(1, "layers:@gwenjs/none")]);
  assert.equal(unknown.status, 1);
  assert.equal(unknown.stdout.includes("unknown rule layers:@gwenjs/none"), true, unknown.stdout);
});

test("the longest prefix decides the layer of a single file", () => {
  const errors = "packages/core/src/engine/engine-errors.ts";
  const files = {
    ...BASE,
    [errors]: 'import { s } from "../system/s.js";\nexport const e = s;\n',
    "packages/core/src/engine/uses-errors.ts": 'import { e } from "./engine-errors.js";\n',
    "packages/core/src/utils/uses-errors.ts": 'import { e } from "../engine/engine-errors.js";\n',
    "packages/core/src/engine-x/z.ts": "export const z = 1;\n",
    "packages/core/src/utils/uses-x.ts": 'import { z } from "../engine-x/z.js";\n',
  };
  const result = arch(files);
  assert.equal(result.status, 1);
  assert.equal(result.stdout.startsWith(`${RULE}\n${errors}:1\n../system/s.js\n${CORE}\n`), true);
  assert.equal(result.stdout.includes("uses-errors.ts"), false, result.stdout);
  assert.equal(result.stdout.includes("uses-x.ts"), false, result.stdout);
  assert.equal(result.stdout.split(`${RULE}\n`).length, 2, result.stdout);
});

test("a .js, an extensionless and a folder import land in the layer of the file reached", () => {
  const from = "packages/core/src/engine/reach.ts";
  const text = [
    'import { a } from "../system/s.js";',
    'import { b } from "../system/s";',
    'import { c } from "../system/w";',
    'import { d } from "../bridge";',
    'import { e } from "../system/missing.js";',
    'import { f } from "../other/o.js";',
    'import { g } from "../utils/a.js";',
    "",
  ].join("\n");
  const files = {
    ...BASE,
    [from]: text,
    "packages/core/src/system/w.tsx": "export const w = 1;\n",
    "packages/core/src/bridge/index.ts": "export const i = 1;\n",
    "packages/core/src/other/o.ts": "export const o = 1;\n",
  };
  const result = arch(files);
  assert.equal(result.status, 1);
  const lines = [...result.stdout.matchAll(new RegExp(`^${from}:(\\d+)$`, "gm"))].map((m) => m[1]);
  assert.deepEqual(lines, ["1", "2", "3", "4"], result.stdout);
});

function mapCheck(extraFiles, rules, write = false) {
  const files = {
    "architecture/map.json": `${JSON.stringify({ units: [UNITS[0]], rules })}\n`,
    "packages/core/package.json": "{}\n",
    "Cargo.toml": "[workspace]\nmembers = []\n",
    "internals-docs/adr/0008-package-layering.md": "# layering\n",
    "internals-docs/adr/0009-core-layers.md": "# core layers\n",
    "packages/core/src/utils/a.ts": "export const a = 1;\n",
    "packages/core/src/utils/a.test.ts": "export const t = 1;\n",
    "packages/core/src/engine/b.ts": "export const b = 1;\n",
    ...extraFiles,
  };
  return withDir(files, (dir) => {
    const run = (arg) =>
      spawnSync(process.execPath, [mapper, arg], { cwd: dir, encoding: "utf8", env: gitEnv() });
    if (write) assert.equal(run("--write").status, 0);
    return run("--check");
  });
}

test("the map check refuses a file in no layer, a shared prefix, a second layers rule, a missing record and zero layers", () => {
  const two = [
    { name: "kernel", paths: ["utils/", "engine/"] },
    { name: "engine", paths: ["engine/"] },
  ];
  const faults = [
    [
      "a file in no layer",
      { "packages/core/src/orphan/x.ts": "export {};\n" },
      [layersRule()],
      /packages\/core\/src\/orphan\/x\.ts is in no layer/,
    ],
    ["a shared prefix", {}, [layersRule(two)], /prefix engine is in two layers/],
    [
      "a second layers rule",
      {},
      [layersRule(), layersRule(LAYERS, { id: "layers:again" })],
      /layers:again: second layers rule for unit @gwenjs\/core/,
    ],
    [
      "a missing record",
      {},
      [layersRule(LAYERS, { record: "0010" })],
      /record 0010 matches no file/,
    ],
    ["zero layers", {}, [layersRule([])], new RegExp(`rule ${RULE}: no layers`)],
  ];
  for (const [name, extra, rules, message] of faults) {
    const result = mapCheck(extra, [edge(CORE), ...rules]);
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, message, name);
  }
  const one = layersRule([{ name: "all", paths: ["utils/", "engine/"] }]);
  const passing = mapCheck({}, [edge(CORE), one], true);
  assert.equal(passing.status, 0, passing.stderr);
});

const TRACKED_FILES = {
  "architecture/map.json": `${JSON.stringify({ units: [UNITS[0]], rules: [edge(CORE), layersRule()] })}\n`,
  "packages/core/package.json": "{}\n",
  "Cargo.toml": "[workspace]\nmembers = []\n",
  "internals-docs/adr/0008-package-layering.md": "# layering\n",
  "internals-docs/adr/0009-core-layers.md": "# core layers\n",
  "packages/core/src/utils/a.ts": "export const a = 1;\n",
  "packages/core/src/engine/b.ts": "export const b = 1;\n",
};

function runMapper(dir, args) {
  return spawnSync(process.execPath, [mapper, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: gitEnv(),
  });
}

/** A git repo whose tracked files are all in a layer, with the generated page already written. */
function withTrackedMap(fn) {
  return withDir(
    TRACKED_FILES,
    (dir) => {
      assert.equal(runMapper(dir, ["--write"]).status, 0);
      return fn(dir);
    },
    true,
  );
}

test("the committed map args ignore an untracked file in no layer and refuse a tracked one", () => {
  withTrackedMap((dir) => {
    put(dir, { [ORPHAN]: "export {};\n" });
    const untracked = runMapper(dir, COMMITTED_MAP_ARGS);
    assert.equal(untracked.status, 0, untracked.stderr);
    assert.equal(untracked.stderr, "");
    git(dir, ["add", "--", ORPHAN]);
    const tracked = runMapper(dir, COMMITTED_MAP_ARGS);
    assert.equal(tracked.status, 1);
    assert.match(tracked.stderr, NO_LAYER);
  });
});

test("in a git repo the default map check refuses an untracked file in no layer that the tracked mode ignores", () => {
  withTrackedMap((dir) => {
    put(dir, { [ORPHAN]: "export {};\n" });
    const tracked = runMapper(dir, ["--check", "--tracked"]);
    assert.equal(tracked.status, 0, tracked.stderr);
    const plain = runMapper(dir, ["--check"]);
    assert.equal(plain.status, 1);
    assert.match(plain.stderr, NO_LAYER);
  });
});

test("the tracked map check outside a git work tree fails with not a git work tree", () => {
  withDir(TRACKED_FILES, (dir) => {
    assert.equal(runMapper(dir, ["--write"]).status, 0);
    const result = runMapper(dir, COMMITTED_MAP_ARGS);
    assert.equal(result.status, 1, result.stdout);
    assert.ok(result.stderr.includes(`not a git work tree: ${realpathSync(dir)}`), result.stderr);
  });
});

test("the tracked map check reads the index and not the tree", () => {
  withTrackedMap((dir) => {
    put(dir, { [ORPHAN]: "export {};\n" });
    git(dir, ["add", "--", ORPHAN]);
    rmSync(join(dir, ORPHAN));
    const result = runMapper(dir, COMMITTED_MAP_ARGS);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, NO_LAYER);
  });
});

function explain(dir, path) {
  const args = [explainer, "--root", dir, path];
  const result = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.split("\n");
}

test("explain prints the layer of a core file", () => {
  const files = {
    "architecture/map.json": `${JSON.stringify(mapOf(RULES))}\n`,
    "internals-docs/adr/0008-package-layering.md": "# layering\n",
    "internals-docs/adr/0009-core-layers.md": "# core layers\n",
  };
  withDir(files, (dir) => {
    for (const [path, layer] of [
      ["packages/core/src/engine/engine-errors.ts", "kernel"],
      ["packages/core/src/engine/c.ts", "engine"],
      ["packages/core/src/index.ts", "entries"],
    ]) {
      const lines = explain(dir, path);
      assert.equal(lines[lines.indexOf(`input: ${path}`) + 1], `layer: ${layer}`, path);
    }
    for (const path of [
      "packages/kit/src/engine/c.ts",
      "packages/core/src/engine/c.test.ts",
      "packages/core/tests/c.ts",
    ]) {
      const lines = explain(dir, path);
      assert.equal(
        lines.some((line) => line.startsWith("layer:")),
        false,
        path,
      );
    }
  });
});

const ORDER = "kernel bridge engine system actor scene tween dev entries".split(" ");
const KERNEL = `types/ utils/ logger/ internal/ core/ components/ context/ hooks/
  schema.ts disposable.ts cleanup-context.ts errors.generated.ts
  engine/engine-api.ts engine/config-error.ts engine/context.ts engine/entity-trace.ts
  engine/wasm-module-handle.ts engine/expected-abi.generated.ts`.split(/\s+/);
const ENTRIES =
  `index.ts bootstrap.ts hmr-entry.ts node.ts testing.ts errors.ts bridge/index.ts dev-install.ts
  system-entry.ts actor-entry.ts scene-entry.ts tween-entry.ts zone-entry.ts
  store-entry.ts`.split(/\s+/);

test("the committed map holds the core layers in order with record 0009", () => {
  const parsed = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const rules = parsed.rules.filter((rule) => rule.kind === "layers");
  assert.equal(rules.length, 1);
  const [rule] = rules;
  assert.equal(rule.id, RULE);
  assert.equal(rule.unit, CORE);
  assert.equal(rule.record, "0009");
  assert.equal(typeof rule.fix === "string" && rule.fix.length > 0, true);
  assert.deepEqual(
    rule.layers.map((layer) => layer.name),
    ORDER,
  );
  const paths = (name) => rule.layers.find((layer) => layer.name === name)?.paths;
  assert.deepEqual(paths("kernel"), KERNEL);
  assert.deepEqual(paths("dev"), ["hmr/", "introspection/", "testing/"]);
  assert.deepEqual(paths("entries"), ENTRIES);
  for (const name of ["bridge", "engine", "system", "actor", "scene", "tween"])
    assert.deepEqual(paths(name), [`${name}/`], name);
  const adrs = readdirSync(join(root, "internals-docs/adr")).filter((n) => n.startsWith("0009-"));
  assert.equal(adrs.length, 1);
  const result = spawnSync(process.execPath, [mapper, ...COMMITTED_MAP_ARGS], {
    cwd: root,
    encoding: "utf8",
    env: gitEnv(),
  });
  assert.equal(result.status, 0, result.stderr);
});

test("the core layers hold no router layer", () => {
  const parsed = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const rule = parsed.rules.find((r) => r.kind === "layers");
  const adr = readFileSync(join(root, "internals-docs/adr/0009-core-layers.md"), "utf8");
  assert.deepEqual(
    {
      names: rule.layers.map((layer) => layer.name).filter((name) => name === "router"),
      adr: /\brouter\b/.test(adr),
    },
    { names: [], adr: false },
  );
});

test("the committed baseline holds no layers entry and the check passes", () => {
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const rows = baseline.entries.filter((row) => row.rule === RULE);
  assert.equal(rows.length === 0, true, "layers entries are left in the baseline");
  const args = [
    "--map",
    "architecture/map.json",
    "--baseline",
    "architecture/baseline.json",
    "--root",
    ".",
  ];
  const result = spawnSync(process.execPath, [checker, ...args], {
    cwd: root,
    encoding: "utf8",
    env: gitEnv(),
  });
  assert.equal(result.status, 0, result.stdout);
  assert.equal(result.stdout, OK);
});
