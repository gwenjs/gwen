import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DependencyCheck } from "./arch-check.mjs";
import { checks } from "./repo-checks.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/arch-check.mjs");
const FIX = "import only an allowed unit";
const REL = "keep the relative import inside the unit";
const COMMAND =
  "node scripts/arch-check.mjs --map architecture/map.json --baseline architecture/baseline.json --root .";

function gitEnv(base = process.env) {
  const env = { ...base };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv() });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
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
    const track = Object.keys(files).filter((rel) => !untracked.has(rel));
    git(dir, ["add", "--", ...track]);
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function pkg(id) {
  const dir = id.slice("@gwenjs/".length);
  return [`packages/${dir}/package.json`, `${JSON.stringify({ name: id })}\n`];
}

function pkgs(...ids) {
  return Object.fromEntries(ids.map((id) => pkg(id)));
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

const names = pkgs(
  "@gwenjs/kit",
  "@gwenjs/core",
  "@gwenjs/math",
  "@gwenjs/schema",
  "@gwenjs/physics3d",
  "@gwenjs/physics3d-fracture",
);

function open(map, dir) {
  return DependencyCheck(map, { entries: [] }, dir).violations;
}

function runCli(cwd) {
  return spawnSync(
    process.execPath,
    [
      script,
      "--map",
      "architecture/map.json",
      "--baseline",
      "architecture/baseline.json",
      "--root",
      ".",
    ],
    { cwd, encoding: "utf8", env: gitEnv() },
  );
}

function coreMap(allow) {
  return mapOf(
    [
      ["@gwenjs/core", "core"],
      ["@gwenjs/physics3d", "plugin"],
    ],
    [edge("@gwenjs/core", allow), edge("@gwenjs/physics3d", ["@gwenjs/core"])],
  );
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
      "packages/kit/src/multi.ts": 'import {\n a,\n} from "@gwenjs/core";\n',
      "packages/kit/src/ok.ts": 'import { a } from "@gwenjs/math";\n',
      "packages/kit/src/bare.ts": "const x = 1;\nimport(x);\n",
    },
    (dir) => {
      const found = open(kitMap, dir);
      for (const file of [
        "packages/kit/src/type.ts",
        "packages/kit/src/dyn.ts",
        "packages/kit/src/re.ts",
        "packages/kit/src/side.ts",
        "packages/kit/src/etype.ts",
      ]) {
        const rows = found.filter((item) => item.file === file);
        assert.equal(rows.length, 1, file);
        assert.equal(rows[0].to, "@gwenjs/core");
        assert.equal(rows[0].rule, "edge:@gwenjs/kit");
      }
      const multi = found.filter((item) => item.file === "packages/kit/src/multi.ts");
      assert.equal(multi.length, 1);
      assert.equal(multi[0].line, 3);
      assert.equal(
        found.some((item) => item.file === "packages/kit/src/ok.ts"),
        false,
      );
      assert.equal(
        found.some((item) => item.file === "packages/kit/src/bare.ts"),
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
    },
    (dir) => {
      const found = open(kitMap, dir);
      const one = (file) => found.filter((item) => item.file === file);
      assert.equal(one("packages/kit/src/sub.ts").length, 1);
      assert.equal(one("packages/kit/src/sub.ts")[0].to, "@gwenjs/core");
      assert.equal(one("packages/kit/src/self.ts").length, 0);
      assert.equal(one("packages/kit/src/self-sub.ts").length, 0);
      assert.equal(one("packages/kit/src/frac.ts").length, 1);
      assert.equal(one("packages/kit/src/frac.ts")[0].to, "@gwenjs/physics3d-fracture");
      assert.equal(one("packages/kit/src/p3.ts").length, 1);
      assert.equal(one("packages/kit/src/p3.ts")[0].to, "@gwenjs/physics3d");
    },
  );
});

test("A3 printed block names rule, file:line, allowed set and fix", () => {
  const map = kitMap;
  withRepo(
    {
      ...names,
      "architecture/map.json": `${JSON.stringify(map)}\n`,
      "architecture/baseline.json": '{"entries":[]}\n',
      "packages/kit/src/a.ts": 'import "@gwenjs/core";\n',
      "packages/kit/src/b.ts": 'import type { T } from "@gwenjs/core";\n',
    },
    (dir) => {
      const found = open(map, dir);
      assert.equal(found.length, 2);
      assert.deepEqual(
        found.map((item) => item.allowed),
        [
          ["@gwenjs/math", "@gwenjs/schema"],
          ["@gwenjs/math", "@gwenjs/schema"],
        ],
      );
      assert.equal(
        found.every((item) => item.fix === FIX),
        true,
      );
      const result = runCli(dir);
      assert.equal(result.status, 1);
      assert.equal(
        result.stderr,
        [
          "rule edge:@gwenjs/kit",
          "packages/kit/src/a.ts:1",
          "specifier @gwenjs/core",
          "to @gwenjs/core",
          "allowed @gwenjs/math, @gwenjs/schema",
          `fix ${FIX}`,
          "",
          "rule edge:@gwenjs/kit",
          "packages/kit/src/b.ts:1",
          "specifier @gwenjs/core",
          "to @gwenjs/core",
          "allowed @gwenjs/math, @gwenjs/schema",
          `fix ${FIX}`,
          "",
        ].join("\n"),
      );
    },
  );
});

test("A4 baseline hit passes and count 2 against 1 fails", () => {
  const file = "packages/kit/src/a.ts";
  const entry = {
    rule: "edge:@gwenjs/kit",
    from: "@gwenjs/kit",
    file,
    to: "@gwenjs/core",
    count: 2,
  };
  withRepo(
    {
      ...names,
      "architecture/map.json": `${JSON.stringify(kitMap)}\n`,
      [file]: 'import "@gwenjs/core";\nimport { a } from "@gwenjs/core";\n',
    },
    (dir) => {
      const hit = DependencyCheck(kitMap, { entries: [entry] }, dir);
      assert.deepEqual(hit.violations, []);
      assert.deepEqual(hit.stale, []);
      writeFileSync(
        join(dir, "architecture/baseline.json"),
        `${JSON.stringify({ entries: [{ ...entry, count: 1 }] })}\n`,
      );
      const over = DependencyCheck(kitMap, { entries: [{ ...entry, count: 1 }] }, dir);
      assert.equal(over.violations.length, 1);
      assert.equal(over.violations[0].line, 2);
      assert.deepEqual(over.stale, []);
      const result = runCli(dir);
      assert.equal(result.status, 1);
    },
  );
});

test("A5 stale and partial stale entries fail", () => {
  const gone = {
    rule: "edge:@gwenjs/kit",
    from: "@gwenjs/kit",
    file: "packages/kit/src/gone.ts",
    to: "@gwenjs/core",
    count: 1,
  };
  const partial = {
    rule: "edge:@gwenjs/kit",
    from: "@gwenjs/kit",
    file: "packages/kit/src/one.ts",
    to: "@gwenjs/core",
    count: 2,
  };
  withRepo(
    {
      ...names,
      "architecture/map.json": `${JSON.stringify(kitMap)}\n`,
      "architecture/baseline.json": `${JSON.stringify({ entries: [gone, partial] })}\n`,
      "packages/kit/src/gone.ts": 'import { a } from "@gwenjs/math";\n',
      "packages/kit/src/one.ts": 'import "@gwenjs/core";\n',
    },
    (dir) => {
      const result = DependencyCheck(kitMap, { entries: [gone, partial] }, dir);
      assert.deepEqual(
        result.stale.map((entry) => entry.file),
        [gone.file, partial.file],
      );
      assert.equal(result.violations.length, 0);
      const cli = runCli(dir);
      assert.equal(cli.status, 1);
      assert.match(cli.stderr, /no longer occurs: remove it from the baseline/);
    },
  );
});

test("A6 invalid baseline entry is rejected by name", () => {
  const file = "packages/kit/src/a.ts";
  withRepo({ ...names, [file]: "export const ready = 1;\n" }, (dir) => {
    const cases = [
      {
        entry: { rule: "missing-rule", from: "@gwenjs/kit", file, to: "@gwenjs/core", count: 1 },
        message: /unknown rule/,
      },
      {
        entry: {
          rule: "edge:@gwenjs/kit",
          from: "@gwenjs/kit",
          file,
          to: "@gwenjs/nope",
          count: 1,
        },
        message: /unknown unit/,
      },
      {
        entry: {
          rule: "edge:@gwenjs/core",
          from: "@gwenjs/core",
          file,
          to: "@gwenjs/math",
          count: 1,
        },
        message: /does not own file/,
      },
    ];
    for (const item of cases) {
      assert.throws(
        () => DependencyCheck(kitMap, { entries: [item.entry] }, dir),
        (error) => {
          assert.match(error.message, new RegExp(`baseline entry ${file}`));
          assert.match(error.message, item.message);
          return true;
        },
      );
    }
  });
});

test("A7 relative import out of the unit is one violation", () => {
  withRepo(
    {
      ...pkgs("@gwenjs/core", "@gwenjs/physics3d"),
      "packages/core/tests/out.ts": 'import { x } from "../../physics3d/src/x";\n',
      "packages/core/tests/near.ts": 'import { x } from "./near-b";\n',
      "packages/core/tests/alias.ts": 'import { x } from "../../vitest.aliases.ts";\n',
    },
    (dir) => {
      const shape = (allow) =>
        open(coreMap(allow), dir).map((item) => ({
          rule: item.rule,
          to: item.to,
          file: item.file,
        }));
      const one = [
        {
          rule: "relative-import",
          to: "@gwenjs/physics3d",
          file: "packages/core/tests/out.ts",
        },
      ];
      assert.deepEqual(shape([]), one);
      assert.deepEqual(shape(["@gwenjs/physics3d"]), one);
    },
  );
});

test("A8 comments and strings are not reported", () => {
  const file = "packages/kit/src/a.ts";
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
    },
    (dir) => {
      const found = open(kitMap, dir);
      assert.deepEqual(
        found.map((item) => ({ file: item.file, line: item.line, specifier: item.specifier })),
        [{ file, line: 7, specifier: "@gwenjs/core" }],
      );
    },
  );
});

test("A9 untracked file is not scanned", () => {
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
      const gitfile = readFileSync(join(root, ".git"), "utf8");
      const gitDir = gitfile.startsWith("gitdir: ")
        ? gitfile.slice("gitdir: ".length).trim()
        : join(root, ".git");
      const prev = process.env.GIT_DIR;
      process.env.GIT_DIR = gitDir;
      try {
        assert.deepEqual(
          open(kitMap, dir).map((item) => item.file),
          [tracked],
        );
      } finally {
        if (prev === undefined) delete process.env.GIT_DIR;
        else process.env.GIT_DIR = prev;
      }
    },
    { untracked: [loose, ignored] },
  );
  const dir = join(
    tmpdir(),
    `arch-dep-nogit-${process.pid}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  try {
    mkdirSync(join(dir, "architecture"), { recursive: true });
    writeFileSync(join(dir, "architecture/map.json"), `${JSON.stringify(kitMap)}\n`);
    writeFileSync(join(dir, "architecture/baseline.json"), '{"entries":[]}\n');
    assert.throws(() => DependencyCheck(kitMap, { entries: [] }, dir), /not a git work tree/);
    const cli = runCli(dir);
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /not a git work tree/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("A10 real repository passes with the baseline", () => {
  const baselinePath = join(root, "architecture/baseline.json");
  const raw = existsSync(baselinePath) ? readFileSync(baselinePath, "utf8") : "";
  const sensor = "packages/physics3d/tests/composables/on-sensor.test.ts";
  assert.equal(raw.includes(sensor), true);
  assert.equal(raw.includes('"#691"'), true);
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const bare = DependencyCheck(map, { entries: [] }, root);
  assert.equal(
    bare.violations.some((item) => item.file === sensor),
    true,
  );
  const result = DependencyCheck(map, JSON.parse(raw), root);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.stale, []);
});

test("A11 repo-checks lists the dependency check", () => {
  assert.equal(checks.includes(COMMAND), true);
});

test("A13 test file edge is reported like production", () => {
  withRepo(
    {
      ...names,
      "packages/kit/src/prod.ts": 'import "@gwenjs/core";\n',
      "packages/kit/tests/t.ts": 'import "@gwenjs/core";\n',
      "packages/kit/bench/b.ts": 'import "@gwenjs/core";\n',
    },
    (dir) => {
      const found = open(kitMap, dir);
      assert.deepEqual(
        found
          .map((item) => ({ file: item.file, rule: item.rule }))
          .sort((a, b) => a.file.localeCompare(b.file)),
        [
          { file: "packages/kit/bench/b.ts", rule: "edge:@gwenjs/kit" },
          { file: "packages/kit/src/prod.ts", rule: "edge:@gwenjs/kit" },
          { file: "packages/kit/tests/t.ts", rule: "edge:@gwenjs/kit" },
        ],
      );
    },
  );
});
