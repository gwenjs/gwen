import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findViolations } from "./arch-check.mjs";
import { checks } from "./repo-checks.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/arch-check.mjs");
const FIX = "import only an allowed unit";
const REL = "keep the relative import inside the unit";
const USAGE = "usage: node scripts/arch-check.mjs --map <file> --baseline <file> --root <dir>\n";
const FILE = "packages/kit/src/bad.ts";

function gitEnv(base = process.env) {
  const env = { ...base };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv() });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}

function runCli(cwd, args) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", env: gitEnv() });
}

function check(dir, map, baseline) {
  writeFileSync(join(dir, "map.json"), `${JSON.stringify(map)}\n`);
  writeFileSync(join(dir, "baseline.json"), `${JSON.stringify(baseline)}\n`);
  return runCli(dir, ["--map", "map.json", "--baseline", "baseline.json", "--root", dir]);
}

function seen(result) {
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function block(rule, file, line, specifier, to, allowed, fix) {
  return `${rule}\n${file}:${line}\n${specifier}\n${to}\nallowed: ${allowed}\n${fix}`;
}

function recorded(count, extra = {}) {
  return {
    rule: "edge:@gwenjs/kit",
    file: FILE,
    to: "@gwenjs/core",
    from: "@gwenjs/kit",
    count,
    ...extra,
  };
}

function withRepo(files, fn, options = {}) {
  const dir = join(tmpdir(), `arch-dep-${process.pid}-${Math.random().toString(16).slice(2)}`);
  const untracked = new Set(options.untracked ?? []);
  mkdirSync(dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    git(dir, ["init", "-b", "main"]);
    git(dir, ["add", "--", ...Object.keys(files).filter((rel) => !untracked.has(rel))]);
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function pkg(id) {
  const dir = id.slice("@gwenjs/".length);
  return [`packages/${dir}/package.json`, `${JSON.stringify({ name: id })}\n`];
}

function edge(from, allow) {
  return { id: `edge:${from}`, kind: "edge", from, allow, record: "0008", fix: FIX };
}

function mapOf(rows, rules) {
  return {
    units: rows.map(([id, role]) => ({
      id,
      kind: "package",
      path: `packages/${id.slice("@gwenjs/".length)}`,
      role,
    })),
    rules: [...rules, { id: "relative-import", kind: "relative-import", record: "0008", fix: REL }],
  };
}

const layers = [
  ["@gwenjs/kit", "tooling"],
  ["@gwenjs/core", "core"],
  ["@gwenjs/math", "core"],
  ["@gwenjs/schema", "schema"],
  ["@gwenjs/physics3d", "plugin"],
  ["@gwenjs/physics3d-fracture", "plugin"],
];
const kitMap = mapOf(layers, [
  edge("@gwenjs/kit", ["@gwenjs/math", "@gwenjs/schema"]),
  edge("@gwenjs/core", ["@gwenjs/kit", "@gwenjs/math", "@gwenjs/schema"]),
  edge("@gwenjs/math", []),
  edge("@gwenjs/schema", []),
  edge("@gwenjs/physics3d", ["@gwenjs/core"]),
  edge("@gwenjs/physics3d-fracture", []),
]);
const names = Object.fromEntries(
  [
    "@gwenjs/kit",
    "@gwenjs/core",
    "@gwenjs/math",
    "@gwenjs/schema",
    "@gwenjs/physics3d",
    "@gwenjs/physics3d-fracture",
  ].map((id) => pkg(id)),
);

function hit(file, extra = {}) {
  return {
    rule: "edge:@gwenjs/kit",
    file,
    line: 1,
    specifier: "@gwenjs/core",
    from: "@gwenjs/kit",
    to: "@gwenjs/core",
    allowed: ["@gwenjs/math", "@gwenjs/schema"],
    fix: FIX,
    ...extra,
  };
}

test("A1 forbidden kit import of core is one violation", () => {
  withRepo(
    {
      ...names,
      "packages/kit/src/type.ts": 'import type { T } from "@gwenjs/core";\n',
      "packages/kit/src/dyn.ts": 'const load = import("@gwenjs/core");\n',
      "packages/kit/src/re.ts": 'export { T } from "@gwenjs/core";\n',
      "packages/kit/src/side.ts": 'import "@gwenjs/core";\n',
      "packages/kit/src/etype.ts": 'export type { T } from "@gwenjs/core";\n',
      "packages/kit/src/ok.ts": 'import { a } from "@gwenjs/math";\n',
      "packages/kit/src/bare.ts": "const x = 1;\nimport(x);\n",
    },
    (dir) => {
      const found = findViolations(kitMap, dir);
      for (const file of [
        "packages/kit/src/type.ts",
        "packages/kit/src/dyn.ts",
        "packages/kit/src/re.ts",
        "packages/kit/src/side.ts",
        "packages/kit/src/etype.ts",
      ])
        assert.deepEqual(
          found.filter((item) => item.file === file),
          [hit(file)],
        );
      assert.equal(
        found.some((item) => item.file.endsWith("/ok.ts")),
        false,
      );
      assert.equal(
        found.some((item) => item.file.endsWith("/bare.ts")),
        false,
      );
    },
  );
});

test("A2 subpath, self import and fracture name resolve", () => {
  withRepo(
    {
      ...names,
      "packages/kit/src/sub.ts": 'import { t } from "@gwenjs/core/testing";\n',
      "packages/kit/src/self.ts": 'import { k } from "@gwenjs/kit";\n',
      "packages/kit/src/self-sub.ts": 'import { k } from "@gwenjs/kit/x";\n',
      "packages/kit/src/frac.ts": 'import { f } from "@gwenjs/physics3d-fracture";\n',
      "packages/kit/src/p3.ts": 'import { p } from "@gwenjs/physics3d/x";\n',
      "packages/kit/src/none.ts": 'import "vitest";\nimport "@gwenjs/coreish";\n',
    },
    (dir) => {
      const found = findViolations(kitMap, dir);
      const one = (file) => found.filter((item) => item.file === file);
      assert.deepEqual(one("packages/kit/src/sub.ts"), [
        hit("packages/kit/src/sub.ts", { specifier: "@gwenjs/core/testing" }),
      ]);
      assert.deepEqual(one("packages/kit/src/self.ts"), []);
      assert.deepEqual(one("packages/kit/src/self-sub.ts"), []);
      assert.equal(one("packages/kit/src/frac.ts").length, 1);
      assert.equal(one("packages/kit/src/frac.ts")[0].to, "@gwenjs/physics3d-fracture");
      assert.equal(one("packages/kit/src/p3.ts").length, 1);
      assert.equal(one("packages/kit/src/p3.ts")[0].to, "@gwenjs/physics3d");
      assert.deepEqual(one("packages/kit/src/none.ts"), []);
    },
  );
});

test("A4 relative import out of the unit is one violation", () => {
  const coreMap = (allow) =>
    mapOf(
      [
        ["@gwenjs/core", "core"],
        ["@gwenjs/physics3d", "plugin"],
      ],
      [edge("@gwenjs/core", allow), edge("@gwenjs/physics3d", ["@gwenjs/core"])],
    );
  withRepo(
    {
      ...Object.fromEntries(["@gwenjs/core", "@gwenjs/physics3d"].map((id) => pkg(id))),
      "packages/core/tests/out.ts": 'import { x } from "../../physics3d/src/x";\n',
      "packages/core/tests/near.ts": 'import { x } from "./near-b";\n',
      "packages/core/tests/alias.ts": 'import { x } from "../../vitest.aliases.ts";\n',
    },
    (dir) => {
      const shape = (allow) =>
        findViolations(coreMap(allow), dir).map((item) => ({
          rule: item.rule,
          to: item.to,
          file: item.file,
        }));
      const one = [
        { rule: "relative-import", to: "@gwenjs/physics3d", file: "packages/core/tests/out.ts" },
      ];
      assert.deepEqual(shape([]), one);
      assert.deepEqual(shape(["@gwenjs/physics3d"]), one);
    },
  );
});

test("A5 comments and strings are not reported", () => {
  const file = "packages/kit/src/a.ts";
  const multi = "packages/kit/src/multi.ts";
  withRepo(
    {
      ...names,
      [file]: [
        '// import "@gwenjs/core"',
        '/* import "@gwenjs/core" */',
        `const a = "import '@gwenjs/core'";`,
        `const b = 'from "@gwenjs/core"';`,
        'const c = `import "@gwenjs/core"`;',
        "import.meta.url;",
        'import "@gwenjs/core";',
        "",
      ].join("\n"),
      [multi]: 'import {\n a,\n} from "@gwenjs/core";\n',
    },
    (dir) => {
      const found = findViolations(kitMap, dir);
      assert.deepEqual(
        found.filter((item) => item.file === file),
        [hit(file, { line: 7 })],
      );
      assert.deepEqual(
        found.filter((item) => item.file === multi),
        [hit(multi, { line: 3 })],
      );
    },
  );
});

test("A6 untracked file is not scanned", () => {
  const tracked = "packages/kit/src/tracked.ts";
  const loose = "packages/kit/src/loose.ts";
  const ignored = "packages/kit/src/ignored.ts";
  withRepo(
    {
      ...names,
      ".gitignore": `${ignored}\n`,
      [tracked]: 'import "@gwenjs/core";\n',
      "packages/kit/src/nope.js": 'import "@gwenjs/core";\n',
      [loose]: 'import "@gwenjs/core";\n',
      [ignored]: 'import "@gwenjs/core";\n',
    },
    (dir) => {
      const resolved = spawnSync("git", ["rev-parse", "--absolute-git-dir"], {
        cwd: root,
        encoding: "utf8",
        env: gitEnv(),
      });
      if ((resolved.status ?? 1) !== 0) throw new Error(resolved.stderr || "git dir");
      const prev = process.env.GIT_DIR;
      process.env.GIT_DIR = resolved.stdout.trim();
      try {
        assert.deepEqual(
          findViolations(kitMap, dir).map((item) => item.file),
          [tracked],
        );
      } finally {
        if (prev === undefined) delete process.env.GIT_DIR;
        else process.env.GIT_DIR = prev;
      }
    },
    { untracked: [loose, ignored] },
  );
  const gone = "packages/kit/src/gone.ts";
  const stay = "packages/kit/src/stay.ts";
  withRepo(
    {
      ...names,
      [gone]: 'import "@gwenjs/core";\n',
      [stay]: 'import "@gwenjs/core";\n',
    },
    (dir) => {
      rmSync(join(dir, gone));
      let files;
      try {
        files = findViolations(kitMap, dir).map((item) => item.file);
      } catch (error) {
        files = error.code;
      }
      assert.deepEqual(files, [stay]);
    },
  );
});

test("A7 test file edge is reported like production", () => {
  withRepo(
    {
      ...names,
      "packages/kit/src/prod.ts": 'import "@gwenjs/core";\n',
      "packages/kit/tests/t.ts": 'import "@gwenjs/core";\n',
      "packages/kit/bench/b.ts": 'import "@gwenjs/core";\n',
    },
    (dir) => {
      assert.deepEqual(
        findViolations(kitMap, dir)
          .map((item) => item.file)
          .sort(),
        ["packages/kit/bench/b.ts", "packages/kit/src/prod.ts", "packages/kit/tests/t.ts"],
      );
    },
  );
});

test("B1 two new forbidden imports print two blocks", () => {
  const out = "packages/core/tests/out.ts";
  const expected = [
    block("relative-import", out, 1, "../../physics3d/src/x", "@gwenjs/physics3d", "none", REL),
    block(
      "edge:@gwenjs/kit",
      FILE,
      1,
      "@gwenjs/core",
      "@gwenjs/core",
      "@gwenjs/math, @gwenjs/schema",
      FIX,
    ),
  ].join("\n\n");
  withRepo(
    {
      ...names,
      [out]: 'import { x } from "../../physics3d/src/x";\n',
      [FILE]: 'import { t } from "@gwenjs/core";\n',
    },
    (dir) => {
      assert.deepEqual(seen(check(dir, kitMap, { entries: [] })), {
        status: 1,
        stdout: `${expected}\n`,
        stderr: "",
      });
    },
  );
});

test("B2 recorded violation and empty baseline print ok", () => {
  const entry = recorded(1);
  withRepo({ ...names, [FILE]: 'import { t } from "@gwenjs/core";\n' }, (dir) => {
    assert.deepEqual(seen(check(dir, kitMap, { entries: [entry] })), {
      status: 0,
      stdout: "arch-check: ok\n",
      stderr: "",
    });
  });
  withRepo({ ...names, "packages/kit/src/ok.ts": 'import { a } from "@gwenjs/math";\n' }, (dir) => {
    assert.deepEqual(seen(check(dir, kitMap, { entries: [] })), {
      status: 0,
      stdout: "arch-check: ok\n",
      stderr: "",
    });
  });
});

test("B3 count above the record fails", () => {
  withRepo({ ...names, [FILE]: 'import "@gwenjs/core";\nimport "@gwenjs/core";\n' }, (dir) => {
    assert.deepEqual(seen(check(dir, kitMap, { entries: [recorded(1)] })), {
      status: 1,
      stdout: `${FILE}: count 2 found, 1 recorded\n`,
      stderr: "",
    });
  });
});

test("B4 stale entry fails with the shrink message", () => {
  const shrink = (file) => `${file}: no longer occurs: remove it from the baseline\n`;
  withRepo({ ...names, [FILE]: 'import "@gwenjs/core";\n' }, (dir) => {
    assert.deepEqual(seen(check(dir, kitMap, { entries: [recorded(2)] })), {
      status: 1,
      stdout: shrink(FILE),
      stderr: "",
    });
  });
  const gone = "packages/kit/src/gone.ts";
  withRepo({ ...names }, (dir) => {
    assert.deepEqual(seen(check(dir, kitMap, { entries: [recorded(1, { file: gone })] })), {
      status: 1,
      stdout: shrink(gone),
      stderr: "",
    });
  });
});

test("B5 entry with unknown rule, unknown to or false from is rejected", () => {
  const cases = [
    [recorded(1, { rule: "nope" }), `${FILE}: unknown rule nope\n`],
    [recorded(1, { to: "@gwenjs/nope" }), `${FILE}: unknown to @gwenjs/nope\n`],
    [
      recorded(1, { from: "@gwenjs/math" }),
      `${FILE}: from @gwenjs/math is not the unit owning file\n`,
    ],
  ];
  withRepo({ ...names }, (dir) => {
    for (const [entry, stdout] of cases) {
      assert.deepEqual(seen(check(dir, kitMap, { entries: [entry] })), {
        status: 1,
        stdout,
        stderr: "",
      });
    }
  });
});

test("B6 entry with a bad count or a duplicate identity is rejected", () => {
  const base = { rule: "edge:@gwenjs/kit", file: FILE, to: "@gwenjs/core", from: "@gwenjs/kit" };
  const cases = [
    [[base], `${FILE}: count is missing\n`],
    [[{ ...base, count: 0 }], `${FILE}: count below 1\n`],
    [[{ ...base, count: 1.5 }], `${FILE}: count is not an integer\n`],
    [[{ ...base, count: "1" }], `${FILE}: count is not an integer\n`],
    [
      [
        { ...base, count: 1 },
        { ...base, count: 2 },
      ],
      `${FILE}: duplicate rule+file+to\n`,
    ],
  ];
  withRepo({ ...names }, (dir) => {
    for (const [entries, stdout] of cases) {
      assert.deepEqual(seen(check(dir, kitMap, { entries })), { status: 1, stdout, stderr: "" });
    }
  });
});

test("B7 missing or invalid map and baseline files exit 2", () => {
  withRepo({ ...names }, (dir) => {
    const baseline = join(dir, "baseline.json");
    const mapFile = join(dir, "map.json");
    writeFileSync(baseline, '{"entries":[]}\n');
    writeFileSync(mapFile, `${JSON.stringify(kitMap)}\n`);
    const badMap = join(dir, "bad-map.json");
    const badBase = join(dir, "bad-base.json");
    const bare = join(dir, "bare.json");
    const objectEntries = join(dir, "object-entries.json");
    writeFileSync(badMap, "{");
    writeFileSync(badBase, "nope");
    writeFileSync(bare, "{}\n");
    writeFileSync(objectEntries, '{"entries":{}}\n');
    const pairs = [
      [join(dir, "no-map.json"), baseline, join(dir, "no-map.json")],
      [badMap, baseline, badMap],
      [mapFile, join(dir, "no-base.json"), join(dir, "no-base.json")],
      [mapFile, badBase, badBase],
      [mapFile, bare, bare],
      [mapFile, objectEntries, objectEntries],
    ];
    for (const [mapPath, basePath, named] of pairs) {
      const result = runCli(dir, ["--map", mapPath, "--baseline", basePath, "--root", dir]);
      assert.deepEqual(seen(result), { status: 2, stdout: "", stderr: `${named}\n` });
    }
  });
});

test("B8 missing argument exits 2 with the usage line", () => {
  const cases = [
    ["--baseline", "baseline.json", "--root", root],
    ["--map", "map.json", "--root", root],
    ["--map", "map.json", "--baseline", "baseline.json"],
  ];
  for (const args of cases) {
    assert.deepEqual(seen(runCli(root, args)), { status: 2, stdout: "", stderr: USAGE });
  }
});

const DEPENDENCY =
  "node scripts/arch-check.mjs --map architecture/map.json --baseline architecture/baseline.json --root .";
const SENSOR = "packages/physics3d/tests/composables/on-sensor.test.ts";
const baselinePath = join(root, "architecture/baseline.json");

function readBaseline() {
  assert.ok(existsSync(baselinePath), "architecture/baseline.json is missing");
  return JSON.parse(readFileSync(baselinePath, "utf8"));
}

function runGate(dir, command) {
  const href = pathToFileURL(join(root, "scripts/repo-checks.mjs")).href;
  const probe = join(dir, "run-gate.mjs");
  writeFileSync(
    probe,
    `import { runChecks } from ${JSON.stringify(href)};\nprocess.exit(runChecks([${JSON.stringify(command)}], process.cwd()));\n`,
  );
  return spawnSync(process.execPath, [probe, command], {
    cwd: dir,
    encoding: "utf8",
    env: gitEnv(),
  });
}

function gateTree(source) {
  return {
    ...names,
    "scripts/arch-check.mjs": readFileSync(script, "utf8"),
    "scripts/arch-exposed.mjs": readFileSync(join(root, "scripts/arch-exposed.mjs"), "utf8"),
    "scripts/arch-identifiers.mjs": readFileSync(
      join(root, "scripts/arch-identifiers.mjs"),
      "utf8",
    ),
    "scripts/arch-map.mjs": readFileSync(join(root, "scripts/arch-map.mjs"), "utf8"),
    "scripts/arch-size.mjs": readFileSync(join(root, "scripts/arch-size.mjs"), "utf8"),
    "scripts/generated-files.mjs": readFileSync(join(root, "scripts/generated-files.mjs"), "utf8"),
    "scripts/move-proof.mjs": readFileSync(join(root, "scripts/move-proof.mjs"), "utf8"),
    "scripts/move-proof-paths.mjs": readFileSync(
      join(root, "scripts/move-proof-paths.mjs"),
      "utf8",
    ),
    "architecture/map.json": `${JSON.stringify(kitMap)}\n`,
    "architecture/baseline.json": '{"entries":[]}\n',
    [FILE]: source,
  };
}

test("C1 repo-checks lists the dependency check after the map check", () => {
  assert.deepEqual(checks, [
    "node scripts/arch-map.mjs --check",
    DEPENDENCY,
    "node scripts/generated-files.mjs --marks",
    "node scripts/generated-files.mjs --check",
    "node scripts/no-reflect.mjs --check",
  ]);
});

test("C2 the real repository passes with the committed baseline", () => {
  const result = runCli(root, [
    "--map",
    "architecture/map.json",
    "--baseline",
    "architecture/baseline.json",
    "--root",
    ".",
  ]);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "arch-check: ok\n");
});

test("C3 the on-sensor entry is gone from the baseline", () => {
  const entries = readBaseline().entries.filter((entry) => entry.file === SENSOR);
  assert.deepEqual(entries, []);
});

test("C4 runChecks fails on a new forbidden import and prints the block", () => {
  assert.match(checks[1] ?? "", /arch-check\.mjs/);
  withRepo(gateTree('import { t } from "@gwenjs/core";\n'), (dir) => {
    const result = runGate(dir, checks[1]);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /edge:@gwenjs\/kit/);
    assert.match(result.stdout, /packages\/kit\/src\/bad\.ts:1/);
    assert.match(result.stdout, /allowed: @gwenjs\/math, @gwenjs\/schema/);
    assert.match(result.stdout, /import only an allowed unit/);
  });
});

test("C5 runChecks passes on an allowed import and prints ok", () => {
  assert.match(checks[1] ?? "", /arch-check\.mjs/);
  withRepo(gateTree('import { a } from "@gwenjs/math";\n'), (dir) => {
    const result = runGate(dir, checks[1]);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, "arch-check: ok\n");
  });
});

test("C6 no baseline entry sits under packages src", () => {
  const src = /^packages\/[^/]+\/src\//;
  for (const entry of readBaseline().entries) {
    assert.ok(entry.count >= 1, entry.file);
    if (
      entry.rule === "names" ||
      /^(?:forbidden-specifier|forbidden-name|layers|size):/.test(entry.rule)
    )
      continue;
    assert.equal(src.test(entry.file), false, entry.file);
  }
});

const GLUE = ["*/wasm/gwen_core*", "gwen_core"];
const SCHEMA_UNITS = [
  "@gwenjs/core",
  "@gwenjs/kit",
  "@gwenjs/app",
  "@gwenjs/vite",
  "@gwenjs/math",
  "@gwenjs/physics-core",
  "@gwenjs/physics2d",
  "@gwenjs/physics3d",
  "@gwenjs/renderer-core",
  "@gwenjs/camera-core",
];

function committedSource(file) {
  const result = spawnSync("git", ["show", `HEAD:${file}`], {
    cwd: root,
    encoding: "utf8",
    env: gitEnv(),
  });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || `git show ${file}`);
  return result.stdout;
}

function restrictedOverrideFiles(config) {
  const out = [];
  for (const entry of config.overrides ?? []) {
    const rules = entry.rules;
    if (
      typeof rules !== "object" ||
      rules === null ||
      !Object.hasOwn(rules, "no-restricted-imports")
    )
      continue;
    const files = entry.files;
    const list = typeof files === "string" ? [files] : Array.isArray(files) ? files : [];
    for (const file of list) out.push(file);
  }
  return out;
}

test("D1 no oxlint override duplicates an edge rule and the real map still catches kit and schema imports", () => {
  const config = JSON.parse(readFileSync(join(root, "oxlint.json"), "utf8"));
  const dupes = restrictedOverrideFiles(config).filter(
    (file) => file.startsWith("packages/schema/") || file.startsWith("packages/kit/"),
  );
  assert.deepEqual(dupes, []);
  const patterns = config.rules["no-restricted-imports"][1].patterns;
  for (const glue of GLUE) assert.equal(patterns.includes(glue), true, glue);
  assert.deepEqual(config.extends, ["scripts/oxlint/cast-exemptions.json"]);

  const kitSrc = "packages/kit/src/edge.ts";
  const kitTest = "packages/kit/tests/edge.ts";
  const schema = "packages/schema/src/edge.ts";
  const files = {
    [kitSrc]: 'import "@gwenjs/core";\n',
    [kitTest]: 'import "@gwenjs/core";\n',
    [schema]: SCHEMA_UNITS.map((id) => `import "${id}";\n`).join(""),
  };
  for (const id of SCHEMA_UNITS) {
    files[`packages/${id.slice("@gwenjs/".length)}/package.json`] =
      `${JSON.stringify({ name: id })}\n`;
  }
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  withRepo(files, (dir) => {
    const found = findViolations(map, dir);
    const edges = (file, rule) => found.filter((item) => item.file === file && item.rule === rule);
    for (const file of [kitSrc, kitTest]) {
      // The core name is judged by the core-dependency rule alone: one verdict per import.
      const hits = edges(file, "core-dependency");
      assert.equal(hits.length, 1, file);
      assert.equal(hits[0].to, "@gwenjs/core");
      assert.equal(edges(file, "edge:@gwenjs/kit").length, 0, file);
    }
    assert.deepEqual(
      edges(schema, "edge:@gwenjs/schema").map((item) => item.to),
      SCHEMA_UNITS.filter((id) => id !== "@gwenjs/core"),
    );
    assert.deepEqual(
      edges(schema, "core-dependency").map((item) => item.to),
      ["@gwenjs/core"],
    );
  });
});

test("D2 deps-graph and kit package tests hold no kit-to-core scan", () => {
  const graph = readFileSync(join(root, "packages/schema/tests/deps-graph.test.ts"), "utf8");
  const start = graph.indexOf("function scanR9()");
  const end = graph.indexOf("function scanR10()");
  assert.ok(start !== -1 && end > start);
  const body = graph.slice(start, end);
  assert.equal(body.includes('source.dir === "kit"'), false);
  assert.match(body, /ownerDirs\.includes\(source\.dir\)/);
  assert.match(body, /SCHEMA_CONTRACTS/);
  assert.match(body, /KIT_CONTRACTS/);
  assert.match(body, /GwenModuleOptions/);

  const kit = readFileSync(join(root, "packages/kit/tests/package-deps.test.ts"), "utf8");
  assert.equal(kit.includes("coreImportStatements"), false);
  assert.equal(kit.includes("no kit src or test file imports @gwenjs/core"), false);
  assert.match(kit, /kit package\.json lists @gwenjs\/schema as its only @gwenjs dependency/);
  assert.match(kit, /kit's isolated type graph contains no core file/);

  const committedGraph = committedSource("packages/schema/tests/deps-graph.test.ts");
  const committedStart = committedGraph.indexOf("function scanR9()");
  const committedEnd = committedGraph.indexOf("function scanR10()");
  assert.ok(committedStart !== -1 && committedEnd > committedStart);
  assert.equal(
    committedGraph.slice(committedStart, committedEnd).includes('source.dir === "kit"'),
    false,
  );
  const committedKit = committedSource("packages/kit/tests/package-deps.test.ts");
  assert.equal(committedKit.includes("coreImportStatements"), false);
  assert.equal(committedKit.includes("no kit src or test file imports @gwenjs/core"), false);
});

const SCHEMA_SRC = "packages/schema/src";
const CORE = "@gwenjs/core";

function schemaHit(file, extra = {}) {
  return {
    rule: "edge:@gwenjs/schema",
    file,
    line: 1,
    specifier: CORE,
    from: "@gwenjs/schema",
    to: CORE,
    allowed: [],
    fix: FIX,
    ...extra,
  };
}

function forms(specifier) {
  return {
    static: `import { a } from "${specifier}";\n`,
    type: `import type { T } from "${specifier}";\n`,
    reexport: `export * from "${specifier}";\n`,
    dynamic: `const load = import("${specifier}");\n`,
    typeImport: `type T = import("${specifier}").X;\n`,
    declare: `declare module "${specifier}" {}\n`,
    reference: `/// <reference types="${specifier}" />\n`,
  };
}

test("E1 every import form of a schema source naming a higher package is one edge violation", () => {
  const files = {};
  for (const [kind, text] of Object.entries(forms(CORE)))
    files[`${SCHEMA_SRC}/bad-${kind}.ts`] = text;
  for (const [kind, text] of Object.entries(forms("@gwenjs/schema")))
    files[`${SCHEMA_SRC}/self-${kind}.ts`] = text;
  const quiet = {
    "line-comment": `// import "${CORE}"\n// declare module "${CORE}"\n// /// <reference types="${CORE}" />\n`,
    "block-comment": `/* import "${CORE}" */\n/* declare module "${CORE}" {} */\n/* /// <reference types="${CORE}" /> */\n`,
    "block-multi": `/*\n/// <reference types="${CORE}" />\n*/\nconst a = 1;\n`,
    "block-tail": `/* a\nb */ /// <reference types="${CORE}" />\n`,
    string: `const a = 'import "${CORE}"';\nconst b = "declare module '${CORE}'";\n`,
    "template-multi": `const a = \`\n/// <reference types="${CORE}" />\n\`;\n`,
    "template-declare": `const a = \`\ndeclare module "${CORE}"\n\`;\n`,
    "ref-path": `/// <reference path="${CORE}" />\n`,
    "ref-lib": `/// <reference lib="${CORE}" />\n`,
    "ref-after-code": `const a = 1; /// <reference types="${CORE}" />\n`,
    "declare-namespace": `declare module Foo {}\ndeclare global {}\n`,
    member: "export interface Holder {\n  cameraManager: unknown;\n}\n",
  };
  for (const [kind, text] of Object.entries(quiet)) files[`${SCHEMA_SRC}/quiet-${kind}.ts`] = text;
  const loose = {
    tight: `///<reference types="${CORE}"/>\n`,
    single: `/// <reference types='${CORE}'/>\n`,
    indented: `const a = 1;\n   \t/// <reference types="${CORE}" />\n`,
  };
  for (const [kind, text] of Object.entries(loose)) files[`${SCHEMA_SRC}/loose-${kind}.ts`] = text;
  withRepo({ ...names, ...files }, (dir) => {
    const found = findViolations(kitMap, dir);
    const one = (file) => found.filter((item) => item.file === file);
    for (const kind of Object.keys(forms(CORE))) {
      const file = `${SCHEMA_SRC}/bad-${kind}.ts`;
      assert.deepEqual(one(file), [schemaHit(file)], kind);
    }
    for (const file of Object.keys(files).filter((name) => /\/(?:self|quiet)-/.test(name)))
      assert.deepEqual(one(file), [], file);
    for (const kind of Object.keys(loose)) {
      const file = `${SCHEMA_SRC}/loose-${kind}.ts`;
      assert.deepEqual(one(file), [schemaHit(file, { line: kind === "indented" ? 2 : 1 })], kind);
    }
  });
});

test("E2 a higher package in a schema manifest dependency field is an edge violation", () => {
  const manifest = [
    "{",
    '  "name": "@gwenjs/schema",',
    '  "devDependencies": {',
    '    "@gwenjs/core": "workspace:*",',
    '    "vite": "^8.0.0"',
    "  },",
    '  "dependencies": {',
    '    "@gwenjs/core": "workspace:*",',
    '    "@gwenjs/schema": "workspace:*",',
    '    "zod": "^4.0.0"',
    "  },",
    '  "peerDependencies": {',
    '    "@gwenjs/input": "^1.0.0"',
    "  },",
    '  "optionalDependencies": {',
    '    "@gwenjs/kit": "workspace:*",',
    '    "@gwenjs/math": "workspace:*"',
    "  }",
    "}",
    "",
  ].join("\n");
  const file = "packages/schema/package.json";
  const kitManifest = `${JSON.stringify({ name: "@gwenjs/kit", dependencies: { [CORE]: "1" } })}\n`;
  withRepo({ ...names, [file]: manifest, "packages/kit/package.json": kitManifest }, (dir) => {
    const shape = findViolations(kitMap, dir).map((item) => ({
      rule: item.rule,
      file: item.file,
      line: item.line,
      specifier: item.specifier,
      from: item.from,
      to: item.to,
      allowed: item.allowed,
      fix: item.fix,
    }));
    const row = (line, specifier, to) => ({
      rule: "edge:@gwenjs/schema",
      file,
      line,
      specifier,
      from: "@gwenjs/schema",
      to,
      allowed: [],
      fix: FIX,
    });
    assert.deepEqual(shape, [
      row(8, CORE, CORE),
      row(13, "@gwenjs/input", "@gwenjs/input"),
      row(16, "@gwenjs/kit", "@gwenjs/kit"),
      row(17, "@gwenjs/math", "@gwenjs/math"),
    ]);
  });
  const rows = readBaseline().entries.filter(
    (entry) => entry.file === file || entry.file.startsWith("packages/schema/src/"),
  );
  assert.deepEqual(rows, []);
});

test("E3 declare module of core in a schema source exits 1 with the edge block", () => {
  const file = `${SCHEMA_SRC}/bad.ts`;
  withRepo({ ...names, [file]: `declare module "${CORE}" {}\n` }, (dir) => {
    assert.deepEqual(seen(check(dir, kitMap, { entries: [] })), {
      status: 1,
      stdout: `${block("edge:@gwenjs/schema", file, 1, CORE, CORE, "none", FIX)}\n`,
      stderr: "",
    });
  });
});

test("E4 the new forms count for every edge rule and feed only edge", () => {
  const forbidden = {
    id: "forbidden-specifier:@gwenjs/kit",
    kind: "forbidden-specifier",
    from: "@gwenjs/kit",
    specifier: "@gwenjs/core/internal",
    files: "all",
    record: "0008",
    fix: "use a public entry",
  };
  const map = { ...kitMap, rules: [...kitMap.rules, forbidden] };
  const at = (name) => `packages/kit/src/${name}.ts`;
  withRepo(
    {
      ...names,
      [at("declare")]: `declare module "${CORE}" {}\n`,
      [at("reference")]: `/// <reference types="${CORE}" />\n`,
      [at("declare-rel")]: 'declare module "../../core/src/x" {}\n',
      [at("reference-rel")]: '/// <reference types="../../core/src/x" />\n',
      [at("declare-internal")]: 'declare module "@gwenjs/core/internal" {}\n',
      [at("reference-internal")]: '/// <reference types="@gwenjs/core/internal" />\n',
      [at("import-internal")]: 'import "@gwenjs/core/internal";\n',
    },
    (dir) => {
      const found = findViolations(map, dir);
      const rules = (name) =>
        found.filter((item) => item.file === at(name)).map((item) => item.rule);
      assert.deepEqual(
        found.filter((item) => item.file === at("declare")),
        [hit(at("declare"))],
      );
      assert.deepEqual(
        found.filter((item) => item.file === at("reference")),
        [hit(at("reference"))],
      );
      assert.deepEqual(rules("declare-rel"), []);
      assert.deepEqual(rules("reference-rel"), []);
      assert.deepEqual(rules("declare-internal"), ["edge:@gwenjs/kit"]);
      assert.deepEqual(rules("reference-internal"), ["edge:@gwenjs/kit"]);
      assert.deepEqual(rules("import-internal"), ["edge:@gwenjs/kit", forbidden.id]);
    },
  );
});

test("module options name is gone from the guards and the generated entries", () => {
  // Pieces stay split so this file does not name the removed interface itself.
  const name = "GwenModule" + "Options";
  for (const rel of [
    "packages/docs-check/tests/helpers/augmentation.ts",
    "packages/schema/tests/deps-graph.test.ts",
    "packages/plugin-conformance/src/framework-entries.generated.ts",
    "scripts/arch-check.test.mjs",
  ]) {
    const hits = readFileSync(join(root, rel), "utf8")
      .split("\n")
      .flatMap((line, index) => (line.includes(name) ? [`${rel}:${index + 1}`] : []));
    assert.deepEqual(hits, []);
  }
});
