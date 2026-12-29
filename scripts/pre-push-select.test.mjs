import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(root, "scripts/pre-push-select.mjs");

const HEAP = "NODE_OPTIONS=--max-old-space-size=8192 ";
const GATES = [
  "node scripts/check-diff-hygiene.mjs",
  "pnpm format:check",
  `${HEAP}pnpm lint`,
  "pnpm typecheck",
];
const CARGO = "pnpm test:cargo";
const CORE_WASM = "pnpm --filter @gwenjs/core test:wasm";
const PHYS2D_WASM = "pnpm --filter @gwenjs/physics2d test:wasm";
const PHYS3D_WASM = "pnpm --filter @gwenjs/physics3d test:wasm";
const INTEG_WASM = "pnpm --filter @gwenjs/integration test:wasm";
const BUNDLE = "pnpm --filter @gwenjs/vite test:bundle";
const SCRIPTS = "pnpm test:scripts";
const RAW_THROW = "pnpm --filter @gwenjs/schema exec vitest run tests/no-raw-throw.test.ts";
const EX_BUILD =
  "pnpm --filter example-hello-3d --workspace-concurrency=1 --if-present example:build";
const EX_TEST =
  "pnpm --filter example-hello-3d --workspace-concurrency=1 --if-present example:test";
const LEAF = "packages/physics3d-fracture/src/a.ts";

// A git hook exports GIT_DIR and friends: the fixture git must use `cwd`.
/** @param {Record<string, string>} extra */
function cleanEnv(extra = {}) {
  /** @type {NodeJS.ProcessEnv} */
  const env = {};
  const dropped = ["PRE_PUSH_FULL", "PRE_PUSH_DRY_RUN", "HYGIENE_BASE", "NODE_OPTIONS"];
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("GIT_") || dropped.includes(key) || value === undefined) continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}

/**
 * @param {string} cwd
 * @param {string[]} args
 */
function git(cwd, args) {
  const result = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
    { cwd, env: cleanEnv(), encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(" ")}`);
  return result.stdout.trim();
}

/**
 * @param {string} cwd
 * @param {string} rel
 * @param {string} content
 */
function put(cwd, rel, content) {
  mkdirSync(dirname(join(cwd, rel)), { recursive: true });
  writeFileSync(join(cwd, rel), content);
}

/**
 * @param {string} cwd
 * @param {string} rel
 */
function change(cwd, rel) {
  put(cwd, rel, "changed\n");
  git(cwd, ["add", "-A"]);
  git(cwd, ["commit", "-m", `change ${rel}`]);
}

/** @param {[string, string, string[]][]} [extra] */
function makeFixture(extra = []) {
  const cwd = mkdtempSync(join(tmpdir(), "pre-push-select-"));
  git(cwd, ["init", "-b", "main"]);
  put(cwd, "pnpm-workspace.yaml", "packages:\n  - packages/*\n  - examples/*\n");
  put(cwd, "package.json", JSON.stringify({ name: "fixture-root", private: true }));
  /** @type {[string, string, string[]][]} */
  const packages = [
    ["packages/schema", "@gwenjs/schema", []],
    ["packages/kit", "@gwenjs/kit", ["@gwenjs/schema"]],
    ["packages/core", "@gwenjs/core", ["@gwenjs/kit"]],
    ["packages/vite", "@gwenjs/vite", ["@gwenjs/core"]],
    ["packages/physics3d-fracture", "@gwenjs/physics3d-fracture", []],
    ["examples/hello-3d", "example-hello-3d", ["@gwenjs/vite"]],
    ...extra,
  ];
  for (const [path, name, deps] of packages) {
    const dependencies = Object.fromEntries(deps.map((dep) => [dep, "workspace:*"]));
    const scripts = { test: "echo ok", "example:build": "echo ok", "example:test": "echo ok" };
    put(
      cwd,
      `${path}/package.json`,
      JSON.stringify({ name, version: "0.0.0", scripts, dependencies }),
    );
  }
  for (const rel of ["scripts/tool.mjs", "crates/gwen-core/src/lib.rs", "docs/index.md"]) {
    put(cwd, rel, "base\n");
  }
  git(cwd, ["add", "-A"]);
  git(cwd, ["commit", "-m", "base"]);
  git(cwd, ["update-ref", "refs/remotes/origin/v1-alpha", "HEAD"]);
  git(cwd, ["checkout", "-q", "-b", "feature"]);
  return cwd;
}

/** @param {(cwd: string) => void} fn */
function withFixture(fn) {
  const cwd = makeFixture();
  try {
    fn(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

/** Physics packages depend on core. They stay out of {@link makeFixture}. */
function withPhysicsFixture(fn) {
  const cwd = makeFixture([
    ["packages/physics2d", "@gwenjs/physics2d", ["@gwenjs/core"]],
    ["packages/physics3d", "@gwenjs/physics3d", ["@gwenjs/core"]],
  ]);
  try {
    fn(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

/**
 * Runs the selector in dry-run mode; the first assertion is the exit status.
 * @param {string} cwd
 * @param {Record<string, string>} [extra]
 */
function plan(cwd, extra = {}) {
  const result = spawnSync(process.execPath, [SCRIPT], {
    cwd,
    env: cleanEnv({ PRE_PUSH_DRY_RUN: "1", ...extra }),
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.split("\n");
  return {
    stdout: result.stdout,
    mode: lines[0],
    selected: lines.find((line) => line.startsWith("selected:")),
    runs: lines.filter((line) => line.startsWith("run: ")).map((line) => line.slice(5)),
  };
}

/** @param {string} cwd */
function testLine(cwd) {
  const mb = git(cwd, ["rev-parse", "origin/v1-alpha"]);
  return `pnpm --filter '...[${mb}]' --filter '!{.}' --workspace-concurrency=1 --no-bail --if-present test`;
}

test("a leaf package change runs the four gates and only its own tests", () => {
  withFixture((cwd) => {
    change(cwd, LEAF);
    const result = plan(cwd);
    assert.deepEqual(result.runs, [...GATES, testLine(cwd), RAW_THROW]);
    assert.equal(result.mode, "mode: selective");
    assert.equal(result.selected, "selected: @gwenjs/physics3d-fracture");
  });
});

test("a package source change runs the no-raw-throw scan once", () => {
  withFixture((cwd) => {
    change(cwd, LEAF);
    const runs = plan(cwd).runs;
    assert.equal(runs.filter((line) => line === RAW_THROW).length, 1);
    assert.equal(runs[runs.indexOf(testLine(cwd)) + 1], RAW_THROW);
  });
  withFixture((cwd) => {
    change(cwd, "docs/index.md");
    assert.deepEqual(plan(cwd).runs, GATES);
  });
  withFixture((cwd) => {
    change(cwd, "packages/physics3d-fracture/tests/a.test.ts");
    assert.deepEqual(plan(cwd).runs, [...GATES, testLine(cwd)]);
  });
  withFixture((cwd) => {
    change(cwd, "packages/schema/src/a.ts");
    const result = plan(cwd);
    assert.ok(result.runs.includes(testLine(cwd)));
    assert.ok(!result.runs.includes(RAW_THROW));
  });
  withFixture((cwd) => {
    change(cwd, LEAF);
    const result = plan(cwd, { PRE_PUSH_FULL: "1" });
    assert.deepEqual(result.runs, [...GATES, "pnpm test"]);
  });
});

test("a kit change selects its dependents", () => {
  withFixture((cwd) => {
    change(cwd, "packages/kit/src/a.ts");
    assert.equal(
      plan(cwd).selected,
      "selected: @gwenjs/core, @gwenjs/kit, @gwenjs/vite, example-hello-3d",
    );
  });
});

test("a docs-only change runs the four gates and no test", () => {
  withFixture((cwd) => {
    change(cwd, "docs/index.md");
    const result = plan(cwd);
    assert.deepEqual(result.runs, GATES);
    assert.equal(result.selected, "selected:");
  });
});

test("a scripts change runs only the scripts tests after the gates", () => {
  withFixture((cwd) => {
    change(cwd, "scripts/tool.mjs");
    assert.deepEqual(plan(cwd).runs, [...GATES, SCRIPTS]);
  });
});

test("a ci.yml change runs the scripts tests", () => {
  withFixture((cwd) => {
    change(cwd, ".github/workflows/ci.yml");
    assert.deepEqual(plan(cwd).runs, [...GATES, SCRIPTS]);
  });
});

test("a crates change runs cargo and the core wasm run", () => {
  withFixture((cwd) => {
    change(cwd, "crates/gwen-core/src/lib.rs");
    assert.deepEqual(plan(cwd).runs, [...GATES, CARGO, CORE_WASM, SCRIPTS]);
  });
});

test("a Cargo.toml change runs cargo and the scripts tests", () => {
  withFixture((cwd) => {
    change(cwd, "Cargo.toml");
    assert.deepEqual(plan(cwd).runs, [...GATES, CARGO, SCRIPTS]);
  });
});

test("a Cargo.lock change runs cargo and the scripts tests", () => {
  withFixture((cwd) => {
    change(cwd, "Cargo.lock");
    assert.deepEqual(plan(cwd).runs, [...GATES, CARGO, SCRIPTS]);
  });
});

test("a non-ASCII path under scripts runs the scripts tests", () => {
  withFixture((cwd) => {
    git(cwd, ["config", "core.quotePath", "true"]);
    change(cwd, "scripts/é.mjs");
    assert.deepEqual(plan(cwd).runs, [...GATES, SCRIPTS]);
  });
});

test("a failing pnpm selection falls back to the full suite", () => {
  withFixture((cwd) => {
    change(cwd, "packages/kit/package.json"); // not valid JSON: pnpm exits non-zero
    const result = plan(cwd);
    assert.equal(result.mode, "mode: full (pnpm selection failed)");
    assert.deepEqual(result.runs, [...GATES, "pnpm test"]);
  });
});

test("a core change runs the core wasm run, the vite bundle test and the examples", () => {
  withFixture((cwd) => {
    change(cwd, "packages/core/src/a.ts");
    const result = plan(cwd);
    assert.deepEqual(result.runs, [
      ...GATES,
      testLine(cwd),
      RAW_THROW,
      CORE_WASM,
      BUNDLE,
      EX_BUILD,
      EX_TEST,
    ]);
  });
});

test("a leaf package outside the wasm tests runs no wasm line", () => {
  withFixture((cwd) => {
    change(cwd, LEAF);
    const wasm = plan(cwd).runs.filter((line) => /test:wasm|test:bundle|example:/.test(line));
    assert.deepEqual(wasm, []);
  });
});

test("an example change runs the example build and test only", () => {
  withFixture((cwd) => {
    change(cwd, "examples/hello-3d/src/a.ts");
    assert.deepEqual(plan(cwd).runs, [...GATES, testLine(cwd), EX_BUILD, EX_TEST]);
  });
});

test("a vite change runs the bundle test", () => {
  withFixture((cwd) => {
    change(cwd, "packages/vite/src/a.ts");
    assert.deepEqual(plan(cwd).runs, [
      ...GATES,
      testLine(cwd),
      RAW_THROW,
      BUNDLE,
      EX_BUILD,
      EX_TEST,
    ]);
  });
});

/** @returns {string[]} sorted names of the packages the integration-wasm tests import */
function importedPackages() {
  const tests = join(root, "packages/core/tests/integration-wasm");
  const packages = join(root, "packages");
  /** @type {Set<string>} */
  const names = new Set();
  for (const entry of readdirSync(tests, { recursive: true })) {
    const file = join(tests, String(entry));
    if (!/\.[cm]?[jt]s$/.test(file)) continue;
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/["'](@gwenjs\/[a-z0-9-]+)(?=[/"'])/g)) names.add(match[1]);
    for (const match of text.matchAll(/["'](\.{1,2}\/[^"']*)["']/g)) {
      const dir = relative(packages, resolve(dirname(file), match[1])).split(sep)[0];
      const manifest = join(packages, dir, "package.json");
      if (dir !== ".." && existsSync(manifest)) {
        names.add(String(JSON.parse(readFileSync(manifest, "utf8")).name));
      }
    }
  }
  return [...names].sort();
}

test("the core wasm run covers every package the integration-wasm tests import", () => {
  const imported = importedPackages();
  assert.ok(imported.includes("@gwenjs/core"), `core not scanned: ${imported}`);
  assert.ok(imported.includes("@gwenjs/kit"), `kit not scanned: ${imported}`);
  /** @param {string} name */
  const dirOf = (name) => `packages/${name.replace("@gwenjs/", "")}`;
  withFixture((cwd) => {
    for (const name of imported) {
      const manifest = `${dirOf(name)}/package.json`;
      if (existsSync(join(cwd, manifest))) continue;
      put(cwd, manifest, JSON.stringify({ name, version: "0.0.0", scripts: { test: "echo ok" } }));
    }
    git(cwd, ["add", "-A"]);
    git(cwd, ["commit", "--allow-empty", "-m", "isolated leaves"]);
    git(cwd, ["update-ref", "refs/remotes/origin/v1-alpha", "HEAD"]);
    for (const name of imported) {
      change(cwd, `${dirOf(name)}/src/a.ts`);
      const runs = plan(cwd).runs;
      assert.ok(runs.includes(CORE_WASM), `${name} is not covered: ${runs.join(" | ")}`);
      git(cwd, ["reset", "-q", "--hard", "origin/v1-alpha"]);
    }
  });
});

test("a cast exemption edit keeps the pre-push plan selective", () => {
  const config = JSON.parse(readFileSync(join(root, "oxlint.json"), "utf8"));
  const extended = config.extends;
  assert.ok(
    Array.isArray(extended) &&
      extended.length === 1 &&
      typeof extended[0] === "string" &&
      extended[0].startsWith("scripts/") &&
      extended[0].endsWith(".json"),
    `oxlint.json extends one scripts/*.json list, got ${JSON.stringify(extended)}`,
  );
  const listPath = extended[0];
  withFixture((cwd) => {
    change(cwd, listPath);
    change(cwd, LEAF);
    const result = plan(cwd);
    assert.equal(result.mode, "mode: selective");
    assert.equal(result.runs.includes("pnpm test"), false, result.runs.join("\n"));
    change(cwd, "oxlint.json");
    const full = plan(cwd);
    assert.ok(full.mode.startsWith("mode: full ("), full.mode);
    assert.equal(full.runs.includes("pnpm test"), true, full.runs.join("\n"));
  });
});

test("a root config change runs the full suite", () => {
  const files = [
    "package.json",
    "pnpm-lock.yaml",
    "tsconfig.base.json",
    "vitest.config.ts",
    "oxlint.json",
    ".husky/pre-push",
  ];
  withFixture((cwd) => {
    for (const file of files) {
      change(cwd, file);
      const result = plan(cwd);
      assert.ok(result.mode.startsWith("mode: full ("), `${file}: ${result.mode}`);
      assert.deepEqual(result.runs, [...GATES, "pnpm test"], file);
      git(cwd, ["reset", "-q", "--hard", "origin/v1-alpha"]);
    }
  });
});

test("PRE_PUSH_FULL=1 runs the full suite", () => {
  withFixture((cwd) => {
    change(cwd, LEAF);
    const result = plan(cwd, { PRE_PUSH_FULL: "1" });
    assert.equal(result.mode, "mode: full (PRE_PUSH_FULL=1)");
    assert.deepEqual(result.runs, [...GATES, "pnpm test"]);
  });
});

test("an absent base ref falls back to the full suite", () => {
  withFixture((cwd) => {
    change(cwd, LEAF);
    const result = plan(cwd, { HYGIENE_BASE: "origin/nope" });
    assert.match(result.mode, /^mode: full \(.*origin\/nope.*\)$/);
    assert.deepEqual(result.runs, [...GATES, "pnpm test"]);
  });
});

test("HYGIENE_BASE moves the base", () => {
  withFixture((cwd) => {
    change(cwd, LEAF);
    change(cwd, "docs/index.md");
    assert.equal(plan(cwd).selected, "selected: @gwenjs/physics3d-fracture");
    assert.equal(plan(cwd, { HYGIENE_BASE: "HEAD~1" }).selected, "selected:");
  });
});

test("a failing gate stops the run and fails the push", () => {
  withFixture((cwd) => {
    change(cwd, LEAF);
    put(cwd, "scripts/check-diff-hygiene.mjs", "process.exit(3);\n"); // untracked: not in the diff
    const result = spawnSync(process.execPath, [SCRIPT], {
      cwd,
      env: cleanEnv({ PRE_PUSH_DRY_RUN: "0" }),
      encoding: "utf8",
    });
    assert.ok(
      result.stdout.includes("pre-push: node scripts/check-diff-hygiene.mjs"),
      result.stderr,
    );
    assert.equal(result.status, 3);
    assert.ok(!result.stdout.includes("pre-push: pnpm format:check"), result.stdout);
  });
});

test("the hook delegates to the selector", () => {
  withFixture((cwd) => {
    change(cwd, LEAF);
    for (const rel of [".husky/pre-push", "scripts/pre-push-select.mjs"]) {
      if (existsSync(join(root, rel))) put(cwd, rel, readFileSync(join(root, rel), "utf8"));
    }
    const hook = spawnSync("sh", [".husky/pre-push"], {
      cwd,
      env: cleanEnv({ PRE_PUSH_DRY_RUN: "1" }),
      encoding: "utf8",
    });
    assert.equal(hook.status, 0, hook.stderr);
    const direct = plan(cwd);
    assert.equal(direct.mode, "mode: selective");
    assert.equal(hook.stdout, direct.stdout);
  });
});

test("the formatter ignores the generated .gwen directories", () => {
  const config = JSON.parse(readFileSync(join(root, ".oxfmtrc.json"), "utf8"));
  assert.ok(config.ignorePatterns.includes("**/.gwen/**"), config.ignorePatterns.join(", "));
});

test("a physics2d change runs its own wasm command", () => {
  withPhysicsFixture((cwd) => {
    change(cwd, "packages/physics2d/src/a.ts");
    assert.deepEqual(plan(cwd).runs, [...GATES, testLine(cwd), RAW_THROW, CORE_WASM, PHYS2D_WASM]);
  });
});

test("a physics3d change runs its own wasm command", () => {
  withPhysicsFixture((cwd) => {
    change(cwd, "packages/physics3d/src/a.ts");
    assert.deepEqual(plan(cwd).runs, [...GATES, testLine(cwd), RAW_THROW, CORE_WASM, PHYS3D_WASM]);
  });
});

test("a core change with physics dependents runs both physics wasm commands", () => {
  withPhysicsFixture((cwd) => {
    change(cwd, "packages/core/src/a.ts");
    assert.deepEqual(plan(cwd).runs, [
      ...GATES,
      testLine(cwd),
      RAW_THROW,
      CORE_WASM,
      PHYS2D_WASM,
      PHYS3D_WASM,
      BUNDLE,
      EX_BUILD,
      EX_TEST,
    ]);
  });
});

/** Sets the switch of this clone, as a developer does. @param {string} cwd */
function light(cwd) {
  git(cwd, ["config", "gwen.prePushLight", "true"]);
}

/** The test line of the changed packages, without their dependents. @param {string} cwd */
function ownLine(cwd) {
  return testLine(cwd).replace("'...[", "'[");
}

const LIGHT = "mode: light (gwen.prePushLight)";
const CODE = "if: needs.changes.outputs.code == 'true'";
/** What each job of ci.yml must say, for the light mode to leave its work to it. */
const CI_JOBS = {
  changes: [
    "            code:\n              - '**'\n              - '!**/*.md'\n              - '!docs/**'\n" +
      "              - '!notes/**'\n              - '!internals-docs/**'\n            stack:",
  ],
  "ts-plan": [`    ${CODE}\n`, 'filters="--filter ...[origin/$BASE...HEAD] --filter !gwen"\n'],
  "typescript-tests": [
    `    ${CODE} && needs.ts-plan.outputs.shards != '0'\n`,
    "matrix: ${{ fromJson(needs.ts-plan.outputs.plan) }}\n",
    "\n            pnpm $FILTERS --workspace-concurrency=1 test\n",
  ],
  "bundle-gate": [`    ${CODE}\n`, "        run: pnpm --filter @gwenjs/vite test:bundle\n"],
  "example-smoke": [
    `    ${CODE}\n`,
    "        run: pnpm --filter example-${{ matrix.example }} example:test\n",
  ],
};

test("light: a changed package runs its own tests, CI runs the rest", () => {
  withPhysicsFixture((cwd) => {
    light(cwd);
    const integration = {
      name: "@gwenjs/integration",
      dependencies: { "@gwenjs/core": "workspace:*" },
    };
    put(cwd, "packages/integration/package.json", JSON.stringify(integration));
    git(cwd, ["add", "-A"]);
    git(cwd, ["commit", "-m", "integration"]);
    git(cwd, ["update-ref", "refs/remotes/origin/v1-alpha", "HEAD"]);
    change(cwd, "packages/kit/src/a.ts");
    const result = plan(cwd);
    assert.equal(result.mode, LIGHT);
    assert.equal(result.selected, "selected: @gwenjs/kit");
    const wasm = [CORE_WASM, PHYS2D_WASM, PHYS3D_WASM, INTEG_WASM];
    assert.deepEqual(result.runs, [...GATES, ownLine(cwd), RAW_THROW, ...wasm]);
  });
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const jobs = new Map(
    ci.split(/\n(?=  [a-z][a-z-]*:\n)/).map((job) => [job.trim().split(":")[0], job]),
  );
  for (const [name, texts] of Object.entries(CI_JOBS)) {
    for (const text of texts) assert.ok(jobs.get(name)?.includes(text), `${name} lost: ${text}`);
  }
  const examples = readdirSync(join(root, "examples")).filter((dir) => {
    const manifest = join(root, "examples", dir, "package.json");
    return existsSync(manifest) && readFileSync(manifest, "utf8").includes('"example:test"');
  });
  const matrix =
    jobs
      .get("example-smoke")
      ?.match(/example: \[(.*)\]\n/)?.[1]
      .split(", ") ?? [];
  assert.deepEqual(matrix.sort(), examples.sort());
});

test("light: a push of Markdown and docs only keeps the dependents, no CI job tests it", () => {
  const files = ["packages/kit/README.md", "docs/a.ts", "notes/a.ts", "internals-docs/a.ts"];
  withFixture((cwd) => {
    light(cwd);
    for (const file of files) change(cwd, file);
    change(cwd, "crates/gwen-core/UNSAFE.md");
    const prose = plan(cwd);
    assert.equal(prose.mode, "mode: selective");
    assert.ok(prose.runs.includes(testLine(cwd)), prose.runs.join("\n"));
    // Not in a commit: CI does not see it.
    put(cwd, "scripts/tool.mjs", "edited\n");
    assert.equal(plan(cwd).mode, "mode: selective");
    change(cwd, "scripts/tool.mjs");
    assert.equal(plan(cwd).mode, LIGHT);
  });
});

test("light: a changed vite, example, crate or root file keeps its own runs", () => {
  withFixture((cwd) => {
    light(cwd);
    /** @type {[string, string[]][]} */
    const cases = [
      ["packages/vite/src/a.ts", [ownLine(cwd), RAW_THROW, BUNDLE]],
      ["examples/hello-3d/src/a.ts", [ownLine(cwd), EX_BUILD, EX_TEST]],
      ["crates/gwen-core/src/lib.rs", [CARGO, CORE_WASM, SCRIPTS]],
      ["package.json", ["pnpm test"]],
    ];
    for (const [file, runs] of cases) {
      change(cwd, file);
      assert.deepEqual(plan(cwd).runs, [...GATES, ...runs], file);
      git(cwd, ["reset", "-q", "--hard", "origin/v1-alpha"]);
    }
  });
});

test("light: PRE_PUSH_FULL=1 wins, and only the switch of the clone counts", () => {
  withFixture((cwd) => {
    light(cwd);
    change(cwd, "packages/kit/src/a.ts");
    assert.equal(plan(cwd).mode, LIGHT);
    assert.deepEqual(plan(cwd, { PRE_PUSH_FULL: "1" }).runs, [...GATES, "pnpm test"]);
    git(cwd, ["config", "gwen.prePushLight", "false"]);
    assert.ok(plan(cwd).runs.includes(testLine(cwd)));
    git(cwd, ["config", "--unset", "gwen.prePushLight"]);
    put(cwd, "global.gitconfig", "[gwen]\n\tprePushLight = true\n");
    const other = plan(cwd, { GIT_CONFIG_GLOBAL: join(cwd, "global.gitconfig") });
    assert.equal(other.mode, "mode: selective");
  });
});

test("the lint line sets the heap option only when NODE_OPTIONS is unset", () => {
  withFixture((cwd) => {
    change(cwd, LEAF);
    assert.equal(plan(cwd).runs[2], `${HEAP}pnpm lint`);
    const preset = plan(cwd, { NODE_OPTIONS: "--max-old-space-size=4096" });
    assert.equal(preset.runs[2], "pnpm lint");
  });
});

test("an integration change runs its own wasm command", () => {
  const cwd = makeFixture([["packages/integration", "@gwenjs/integration", ["@gwenjs/core"]]]);
  try {
    change(cwd, "packages/integration/tests/a.test.ts");
    assert.deepEqual(plan(cwd).runs, [...GATES, testLine(cwd), INTEG_WASM]);
    git(cwd, ["reset", "-q", "--hard", "origin/v1-alpha"]);
    // The package depends on core: a core change reaches it too.
    change(cwd, "packages/core/src/a.ts");
    assert.ok(plan(cwd).runs.includes(INTEG_WASM));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
