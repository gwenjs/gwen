import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findViolations } from "./arch-check.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const checkScript = join(root, "scripts/arch-check.mjs");
const SPEC = "@gwenjs/core/internal";
const FIX = "import a public entry of @gwenjs/core, not @gwenjs/core/internal";
const RULE = "forbidden-specifier:@gwenjs/physics2d";
const SIX = [
  "@gwenjs/physics-core",
  "@gwenjs/physics2d",
  "@gwenjs/physics3d",
  "@gwenjs/physics3d-fracture",
  "@gwenjs/renderer-core",
  "@gwenjs/camera-core",
];

function git(cwd, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}

function withRepo(files, fn) {
  const dir = join(
    tmpdir(),
    `arch-forbidden-files-${process.pid}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    git(dir, ["init", "-b", "main"]);
    git(dir, ["add", "--", ...Object.keys(files)]);
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function name(id) {
  return id.slice("@gwenjs/".length);
}

function unit(id) {
  return { id, kind: "package", path: `packages/${name(id)}`, role: "plugin" };
}

function packages(ids) {
  return Object.fromEntries(
    ids.map((id) => [`packages/${name(id)}/package.json`, `${JSON.stringify({ name: id })}\n`]),
  );
}

function quote(spec) {
  return `import { a } from "${spec}";\n`;
}

function forbid(from, files) {
  const rule = {
    id: `forbidden-specifier:${from}`,
    kind: "forbidden-specifier",
    from,
    specifier: SPEC,
    record: "0008",
    fix: FIX,
  };
  return files === undefined ? rule : { ...rule, files };
}

function edge(from) {
  return {
    id: `edge:${from}`,
    kind: "edge",
    from,
    allow: ["@gwenjs/core"],
    record: "0008",
    fix: "import only an allowed unit",
  };
}

function mapOf(files, ids = ["@gwenjs/physics2d"]) {
  const all = ["@gwenjs/core", ...ids, "@gwenjs/app", "@gwenjs/vite"];
  return {
    units: all.map(unit),
    rules: [
      ...all.filter((id) => id !== "@gwenjs/core").map(edge),
      ...ids.map((id) => forbid(id, files)),
    ],
  };
}

function check(dir, map, baseline) {
  writeFileSync(join(dir, "map.json"), `${JSON.stringify(map)}\n`);
  writeFileSync(join(dir, "baseline.json"), `${JSON.stringify(baseline)}\n`);
  return spawnSync(
    process.execPath,
    [checkScript, "--map", "map.json", "--baseline", "baseline.json", "--root", dir],
    { cwd: dir, encoding: "utf8" },
  );
}

function blockHeads(stdout) {
  return stdout
    .trim()
    .split("\n\n")
    .map((block) => block.split("\n").slice(0, 2).join("\n"));
}

function entry(file, count) {
  return { rule: RULE, file, to: "@gwenjs/core", from: "@gwenjs/physics2d", count };
}

test("files all: tests, bench and colocated test imports fail with rule id and file:line, app and vite give none", () => {
  const hits = [
    "packages/physics2d/tests/a.ts",
    "packages/physics2d/bench/a.ts",
    "packages/physics2d/src/a.test.ts",
  ];
  const quiet = ["packages/app/tests/a.ts", "packages/vite/src/a.test.ts", "packages/vite/a.ts"];
  const files = packages(["@gwenjs/core", "@gwenjs/physics2d", "@gwenjs/app", "@gwenjs/vite"]);
  for (const file of [...hits, ...quiet]) files[file] = `const x = 1;\n${quote(SPEC)}`;
  withRepo(files, (dir) => {
    const result = check(dir, mapOf("all"), { entries: [] });
    assert.equal(result.status, 1, result.stdout);
    const heads = blockHeads(result.stdout);
    assert.deepEqual(heads.slice().sort(), hits.map((file) => `${RULE}\n${file}:2`).sort());
    for (const file of quiet) assert.ok(!result.stdout.includes(file), file);
  });
});

test("files all: static, dynamic and typeof imports in tests count once, a mock call and a string give none", () => {
  const forms = {
    "packages/physics2d/tests/static.ts": quote(SPEC),
    "packages/physics2d/tests/dynamic.ts": `await import("${SPEC}");\n`,
    "packages/physics2d/bench/typeof.ts": `type T = typeof import("${SPEC}");\n`,
  };
  const quiet = {
    "packages/physics2d/tests/mock.ts": `${["vi", "mock"].join(".")}("${SPEC}", () => ({}));\n`,
    "packages/physics2d/tests/string.ts": `const s = "${SPEC}";\n`,
  };
  withRepo({ ...packages(["@gwenjs/core", "@gwenjs/physics2d"]), ...forms, ...quiet }, (dir) => {
    const found = findViolations(mapOf("all"), dir).filter((item) => item.rule === RULE);
    for (const file of Object.keys(forms))
      assert.equal(found.filter((item) => item.file === file).length, 1, file);
    for (const file of Object.keys(quiet))
      assert.equal(found.filter((item) => item.file === file).length, 0, file);
  });
});

test("real map: six rules take files all and no other rule has files", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const withFiles = map.rules.filter((rule) => Object.hasOwn(rule, "files"));
  assert.deepEqual(withFiles.map((rule) => rule.from).sort(), [...SIX].sort());
  for (const rule of withFiles) {
    assert.equal(rule.kind, "forbidden-specifier", rule.id);
    assert.equal(rule.files, "all", rule.id);
  }
});

test("real tree: recorded rows equal measured test and bench imports", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const ids = new Set(
    map.rules.filter((rule) => rule.kind === "forbidden-specifier").map((rule) => rule.id),
  );
  const measured = new Map();
  for (const item of findViolations(map, root)) {
    if (!ids.has(item.rule)) continue;
    const key = `${item.rule}\0${item.file}\0${item.to}\0${item.from}`;
    measured.set(key, (measured.get(key) ?? 0) + 1);
  }
  assert.ok(
    measured.has(
      "forbidden-specifier:@gwenjs/physics3d\0packages/physics3d/tests/entity-api.test.ts\0@gwenjs/core\0@gwenjs/physics3d",
    ),
  );
  const rows = baseline.entries.filter((row) => ids.has(row.rule));
  const recorded = new Map();
  for (const row of rows) {
    recorded.set(`${row.rule}\0${row.file}\0${row.to}\0${row.from}`, row.count);
    assert.match(row.ticket, /^#\d+$/, row.file);
    assert.ok(typeof row.reason === "string" && row.reason.length > 0, row.file);
  }
  assert.deepEqual(recorded, measured);
  const real = spawnSync(
    process.execPath,
    [
      checkScript,
      "--map",
      "architecture/map.json",
      "--baseline",
      "architecture/baseline.json",
      "--root",
      root,
    ],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(real.status, 0, real.stdout);
});

test("real tree: no forbidden-specifier import is measured or recorded", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const ids = new Set(
    map.rules.filter((rule) => rule.kind === "forbidden-specifier").map((rule) => rule.id),
  );
  const measured = findViolations(map, root).filter((item) => ids.has(item.rule));
  const recorded = baseline.entries.filter((row) => ids.has(row.rule));
  assert.deepEqual(
    { measured: measured.map((item) => item.file), recorded: recorded.map((row) => row.file) },
    { measured: [], recorded: [] },
  );
});

test("files all: full baseline passes, count 1 and a removed row fail", () => {
  const file = "packages/physics2d/tests/a.ts";
  const files = {
    ...packages(["@gwenjs/core", "@gwenjs/physics2d"]),
    [file]: `${quote(SPEC)}${quote(SPEC)}`,
  };
  withRepo(files, (dir) => {
    const map = mapOf("all");
    const full = check(dir, map, { entries: [entry(file, 2)] });
    assert.equal(full.status, 0, full.stdout);
    const short = check(dir, map, { entries: [entry(file, 1)] });
    assert.equal(short.status, 1);
    assert.equal(short.stdout, `${file}: count 2 found, 1 recorded\n`);
    const removed = check(dir, map, { entries: [] });
    assert.equal(removed.status, 1);
    assert.ok(removed.stdout.includes(`${RULE}\n${file}:1`), removed.stdout);
  });
});

test("files all: an invalid files value is refused with the rule id", () => {
  const files = {
    ...packages(["@gwenjs/core", "@gwenjs/physics2d"]),
    "packages/physics2d/src/a.ts": "export const quiet = 1;\n",
  };
  withRepo(files, (dir) => {
    for (const bad of ["al", "tests", 1]) {
      const result = check(dir, mapOf(bad), { entries: [] });
      assert.equal(result.status, 1, `${bad}: ${result.stdout}`);
      assert.ok(result.stdout.includes(RULE), result.stdout);
      assert.ok(result.stdout.includes("files"), result.stdout);
    }
  });
});
