import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DependencyCheck, findViolations } from "./arch-check.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const checkScript = join(root, "scripts/arch-check.mjs");
const mapScript = join(root, "scripts/arch-map.mjs");
const explainScript = join(root, "scripts/arch-explain.mjs");
const SPEC = "@gwenjs/core/internal";
const FIX =
  "import a public entry of @gwenjs/core, not @gwenjs/core/internal; look the engine up with tryUseEngine from @gwenjs/kit";
const RULE = "forbidden-specifier:@gwenjs/physics2d";
const UNITS = [
  "@gwenjs/physics-core",
  "@gwenjs/physics2d",
  "@gwenjs/physics3d",
  "@gwenjs/physics3d-fracture",
  "@gwenjs/renderer-core",
  "@gwenjs/camera-core",
];
const ADR = "internals-docs/adr/0008-package-layering.md";

function git(cwd, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}

function withRepo(files, fn) {
  const dir = join(
    tmpdir(),
    `arch-forbidden-${process.pid}-${Math.random().toString(16).slice(2)}`,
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

function withTree(files, fn) {
  const dir = join(
    tmpdir(),
    `arch-forbidden-map-${process.pid}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function pkgName(id) {
  return id.slice("@gwenjs/".length);
}

function unit(id) {
  return { id, kind: "package", path: `packages/${pkgName(id)}`, role: "plugin" };
}

function forbid(from) {
  return {
    id: `forbidden-specifier:${from}`,
    kind: "forbidden-specifier",
    from,
    specifier: SPEC,
    record: "0008",
    fix: FIX,
  };
}

function edge(from, allow) {
  return {
    id: `edge:${from}`,
    kind: "edge",
    from,
    allow,
    record: "0008",
    fix: "import only an allowed unit",
  };
}

function pluginMap() {
  const ids = ["@gwenjs/core", "@gwenjs/kit", "@gwenjs/camera-core", ...UNITS];
  const unique = [...new Set(ids)];
  return {
    units: unique.map(unit),
    rules: [
      ...unique.map((id) =>
        edge(
          id,
          id === "@gwenjs/physics3d-fracture"
            ? []
            : ["@gwenjs/core", "@gwenjs/kit", "@gwenjs/camera-core"],
        ),
      ),
      ...UNITS.map((id) => forbid(id)),
    ],
  };
}

function packages(ids) {
  return Object.fromEntries(
    ids.map((id) => [`packages/${pkgName(id)}/package.json`, `${JSON.stringify({ name: id })}\n`]),
  );
}

function quote(spec) {
  return `import { a } from "${spec}";\n`;
}

function readMap() {
  return JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
}

function readBaseline() {
  return JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
}

function forbiddenHits(map, dir) {
  const ids = new Set(
    (map.rules ?? []).filter((rule) => rule.kind === "forbidden-specifier").map((rule) => rule.id),
  );
  return findViolations(map, dir).filter((item) => ids.has(item.rule));
}

function check(dir) {
  return spawnSync(
    process.execPath,
    [
      checkScript,
      "--map",
      "architecture/map.json",
      "--baseline",
      "architecture/baseline.json",
      "--root",
      dir,
    ],
    { cwd: dir, encoding: "utf8" },
  );
}

test("A1 physics2d src importing core internal fails with rule, file line, specifier", () => {
  const file = "packages/physics2d/src/a.ts";
  const map = pluginMap();
  withRepo(
    {
      ...packages(["@gwenjs/core", "@gwenjs/physics2d"]),
      "architecture/map.json": `${JSON.stringify(map)}\n`,
      "architecture/baseline.json": `${JSON.stringify({ entries: [] })}\n`,
      [file]: `import "${SPEC}";\n`,
    },
    (dir) => {
      const result = check(dir);
      assert.equal(result.status, 1);
      assert.match(result.stdout, /forbidden-specifier:@gwenjs\/physics2d/);
      assert.match(result.stdout, /packages\/physics2d\/src\/a\.ts:1/);
      assert.match(result.stdout, /@gwenjs\/core\/internal/);
    },
  );
});

test("A2 four import forms and two imports in one file", () => {
  const map = pluginMap();
  const forms = {
    "packages/physics2d/src/static.ts": quote(SPEC),
    "packages/physics2d/src/export.ts": `export { a } from "${SPEC}";\n`,
    "packages/physics2d/src/dynamic.ts": `import("${SPEC}");\n`,
    "packages/physics2d/src/type.ts": `import type { a } from "${SPEC}";\n`,
    "packages/physics2d/src/two.ts": `${quote(SPEC)}${quote(SPEC)}`,
  };
  withRepo({ ...packages(["@gwenjs/core", "@gwenjs/physics2d"]), ...forms }, (dir) => {
    const found = findViolations(map, dir).filter((item) => item.rule === RULE);
    for (const file of Object.keys(forms)) {
      const rows = found.filter((item) => item.file === file);
      assert.equal(rows.length, file.endsWith("two.ts") ? 2 : 1, file);
    }
  });
});

test("A3 six units hit on the real map, app and vite give none", () => {
  const map = readMap();
  const ids = [...UNITS, "@gwenjs/app", "@gwenjs/vite"];
  const files = packages(["@gwenjs/core"]);
  for (const id of ids) files[`packages/${pkgName(id)}/src/hit.ts`] = quote(SPEC);
  withRepo(files, (dir) => {
    const found = findViolations(map, dir);
    const of = (id) => found.filter((item) => item.rule === `forbidden-specifier:${id}`);
    const physics = of("@gwenjs/physics2d");
    assert.equal(physics.length, 1);
    assert.equal(physics[0].to, "@gwenjs/core");
    for (const id of UNITS) {
      const rows = of(id);
      assert.equal(rows.length, 1, id);
      assert.equal(rows[0].to, "@gwenjs/core");
    }
    assert.equal(of("@gwenjs/app").length, 0);
    assert.equal(of("@gwenjs/vite").length, 0);
  });
});

test("A4 tests and bench files give no hit", () => {
  const map = pluginMap();
  const files = packages(["@gwenjs/core", ...UNITS]);
  for (const id of UNITS) {
    const dir = `packages/${pkgName(id)}`;
    files[`${dir}/src/a.ts`] = quote(SPEC);
    files[`${dir}/tests/a.ts`] = quote(SPEC);
    files[`${dir}/bench/a.ts`] = quote(SPEC);
  }
  withRepo(files, (dir) => {
    const found = forbiddenHits(map, dir);
    assert.equal(found.filter((item) => item.file.endsWith("/src/a.ts")).length, UNITS.length);
    assert.equal(
      found.filter((item) => item.file.includes("/tests/") || item.file.includes("/bench/")).length,
      0,
    );
  });
});

test("A5 public, longer and sibling specifiers give no hit", () => {
  const map = pluginMap();
  const quiet = [
    "@gwenjs/core",
    "@gwenjs/core/actor",
    "@gwenjs/kit",
    "@gwenjs/core/internals",
    "@gwenjs/camera-core/internal",
  ];
  const files = packages([
    "@gwenjs/core",
    "@gwenjs/kit",
    "@gwenjs/camera-core",
    "@gwenjs/physics2d",
  ]);
  files["packages/physics2d/src/exact.ts"] = quote(SPEC);
  for (const spec of quiet) {
    files[`packages/physics2d/src/${spec.replaceAll("@", "").replaceAll("/", "-")}.ts`] =
      quote(spec);
  }
  withRepo(files, (dir) => {
    const found = findViolations(map, dir).filter((item) => item.rule === RULE);
    assert.equal(found.filter((item) => item.specifier === SPEC).length, 1);
    for (const spec of quiet)
      assert.equal(found.filter((item) => item.specifier === spec).length, 0, spec);
  });
});

test("A6 real rule fix text is in the output", () => {
  const map = readMap();
  const rule = map.rules.find(
    (item) => item.kind === "forbidden-specifier" && item.from === "@gwenjs/physics2d",
  );
  assert.equal(rule && rule.fix, FIX);
  const file = "packages/physics2d/src/a.ts";
  withRepo(
    {
      ...packages(["@gwenjs/core", "@gwenjs/physics2d"]),
      "architecture/map.json": `${JSON.stringify(map)}\n`,
      "architecture/baseline.json": `${JSON.stringify({ entries: [] })}\n`,
      [file]: quote(SPEC),
    },
    (dir) => {
      const result = check(dir);
      assert.equal(result.status, 1);
      assert.ok(result.stdout.includes(FIX));
    },
  );
});

test("A7 map check refuses unknown from and empty specifier", () => {
  const known = { id: "@gwenjs/app", kind: "package", path: "packages/app", role: "tooling" };
  const rules = [
    edge("@gwenjs/app", []),
    {
      id: "bad-from",
      kind: "forbidden-specifier",
      from: "@gwenjs/nope",
      specifier: SPEC,
      record: "0008",
      fix: FIX,
    },
    {
      id: "blank",
      kind: "forbidden-specifier",
      from: "@gwenjs/app",
      specifier: "",
      record: "0008",
      fix: FIX,
    },
  ];
  withTree(
    {
      "architecture/map.json": `${JSON.stringify({ units: [known], rules: [edge("@gwenjs/app", [])] })}\n`,
      "packages/app/package.json": "{}\n",
      [ADR]: "# ADR 0008 — Package layering\n",
    },
    (dir) => {
      const wrote = spawnSync(process.execPath, [mapScript, "--write"], {
        cwd: dir,
        encoding: "utf8",
      });
      assert.equal(wrote.status, 0, wrote.stderr);
      writeFileSync(
        join(dir, "architecture/map.json"),
        `${JSON.stringify({ units: [known], rules })}\n`,
      );
      const result = spawnSync(process.execPath, [mapScript, "--check"], {
        cwd: dir,
        encoding: "utf8",
      });
      assert.match(result.stderr, /rule bad-from: unknown unit @gwenjs\/nope/);
      assert.match(result.stderr, /rule blank: empty specifier/);
      assert.equal(result.status, 1);
    },
  );
});

test("A8 explain prints the forbidden-specifier rule", () => {
  const result = spawnSync(
    process.execPath,
    [explainScript, "packages/physics2d/src/plugin/index.ts"],
    {
      cwd: root,
      encoding: "utf8",
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /rule: forbidden-specifier:@gwenjs\/physics2d/);
  assert.match(result.stdout, /kind: forbidden-specifier/);
});

test("A9 baseline holds the 25 recorded files", () => {
  const map = readMap();
  const ids = new Set(
    map.rules.filter((rule) => rule.kind === "forbidden-specifier").map((rule) => rule.id),
  );
  const entries = readBaseline().entries.filter((entry) => ids.has(entry.rule));
  assert.equal(entries.length, 25);
  const plugin = entries.find((entry) => entry.file === "packages/physics2d/src/plugin/index.ts");
  assert.equal(plugin && plugin.count, 2);
  for (const entry of entries) {
    assert.equal(entry.ticket, "#784");
    assert.equal(typeof entry.reason, "string");
    assert.notEqual(entry.reason.trim(), "");
    assert.equal(entry.to, "@gwenjs/core");
  }
  const measured = new Map();
  for (const item of findViolations(map, root)) {
    if (!ids.has(item.rule)) continue;
    const key = `${item.rule}\0${item.file}\0${item.to}\0${item.from}`;
    measured.set(key, (measured.get(key) ?? 0) + 1);
  }
  const recorded = new Map(
    entries.map((entry) => [
      `${entry.rule}\0${entry.file}\0${entry.to}\0${entry.from}`,
      entry.count,
    ]),
  );
  assert.deepEqual(measured, recorded);
});

test("A10 removed entry prints rule id and fix", () => {
  const file = "packages/physics2d/src/a.ts";
  withRepo(
    {
      ...packages(["@gwenjs/core", "@gwenjs/physics2d"]),
      [file]: quote(SPEC),
    },
    (dir) => {
      const result = DependencyCheck(pluginMap(), { entries: [] }, dir);
      assert.equal(result.code, 1);
      assert.match(result.stdout, /forbidden-specifier:@gwenjs\/physics2d/);
      assert.ok(result.stdout.includes(FIX));
    },
  );
});

test("A11 extra import prints count found and recorded", () => {
  const file = "packages/physics2d/src/a.ts";
  const entry = {
    rule: RULE,
    file,
    to: "@gwenjs/core",
    from: "@gwenjs/physics2d",
    count: 1,
  };
  withRepo(
    {
      ...packages(["@gwenjs/core", "@gwenjs/physics2d"]),
      [file]: `${quote(SPEC)}${quote(SPEC)}`,
    },
    (dir) => {
      const result = DependencyCheck(pluginMap(), { entries: [entry] }, dir);
      assert.equal(result.code, 1);
      assert.equal(result.stdout, `${file}: count 2 found, 1 recorded\n`);
    },
  );
});

test("A12 stale entry prints remove it from the baseline", () => {
  const file = "packages/physics2d/src/a.ts";
  const entry = {
    rule: RULE,
    file,
    to: "@gwenjs/core",
    from: "@gwenjs/physics2d",
    count: 1,
  };
  const map = pluginMap();
  const pkgs = packages(["@gwenjs/core", "@gwenjs/physics2d"]);
  withRepo({ ...pkgs, [file]: quote(SPEC) }, (dir) => {
    const live = DependencyCheck(map, { entries: [entry] }, dir);
    assert.equal(live.code, 0, live.stdout);
  });
  withRepo({ ...pkgs, [file]: "export const quiet = 1;\n" }, (dir) => {
    const gone = DependencyCheck(map, { entries: [entry] }, dir);
    assert.equal(gone.code, 1);
    assert.match(gone.stdout, /no longer occurs: remove it from the baseline/);
  });
});

test("A13 real map holds the six rules", () => {
  const rules = readMap().rules.filter((rule) => rule.kind === "forbidden-specifier");
  assert.equal(rules.length, 6);
  assert.deepEqual(rules.map((rule) => rule.from).sort(), [...UNITS].sort());
  for (const rule of rules) {
    assert.equal(rule.specifier, SPEC);
    assert.equal(rule.record, "0008");
  }
});
