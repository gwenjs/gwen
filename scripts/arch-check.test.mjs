import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findViolations } from "./arch-check.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIX = "import only an allowed unit";
const REL = "keep the relative import inside the unit";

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
