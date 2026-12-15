import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findLines } from "./no-reflect.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(repoRoot, "scripts/no-reflect.mjs");
// The word is built here so that no scope file holds it.
const WORD = "Ref" + "lect";
const DESCRIPTOR = "Object.getOwnPropertyDescriptor";

function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: cleanEnv() });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}

/** Run `fn` on a temp git repo holding `files`; only `tracked` paths are added to the index. */
function withRepo(files, fn, tracked = Object.keys(files)) {
  const dir = join(tmpdir(), `no-reflect-${process.pid}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    git(dir, ["init", "-b", "main"]);
    if (tracked.length > 0) git(dir, ["add", "--", ...tracked]);
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function check(root) {
  const args = [SCRIPT, "--check"];
  if (root !== undefined) args.push("--root", root);
  const result = spawnSync("node", args, { encoding: "utf8", env: cleanEnv(), cwd: repoRoot });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

test("reports a planted global in a source file with file and line", () => {
  withRepo({ "packages/a/src/x.ts": `const a = 1;\nconst b = ${WORD}.get(a, "k");\n` }, (dir) => {
    const found = check(dir);
    assert.equal(found.status, 1);
    assert.match(found.out, /packages\/a\/src\/x\.ts:2/);
  });
});

test("reports a planted global in a test file with file and line", () => {
  withRepo({ "packages/a/tests/x.test.ts": `\n\n${WORD}.set(a, "k", 1);\n` }, (dir) => {
    const found = check(dir);
    assert.equal(found.status, 1);
    assert.match(found.out, /packages\/a\/tests\/x\.test\.ts:3/);
  });
});

test("reports a descriptor value read, direct and optional", () => {
  withRepo(
    {
      "a.ts": `const a = 1;\nconst v = ${DESCRIPTOR}(o, "k").value;\n`,
      "b.ts": `const v = ${DESCRIPTOR}(o, "k")?.value;\n`,
    },
    (dir) => {
      const found = check(dir);
      assert.equal(found.status, 1);
      assert.match(found.out, /a\.ts:2/);
      assert.match(found.out, /b\.ts:1/);
    },
  );
});

test("accepts strings, comments, member names and descriptor save and restore", () => {
  const files = {
    "ok.ts": [
      `const s = "${WORD}.get";`,
      `const t = \`${WORD} \${s}\`;`,
      `// ${WORD}.get(a, b)`,
      `/* ${WORD} */`,
      `const m = obj.${WORD};`,
      `const d = ${DESCRIPTOR}(o, "k");`,
      `if (d) Object.defineProperty(o, "k", d);`,
      `const e = ${DESCRIPTOR}(o, "k")?.enumerable;`,
    ].join("\n"),
  };
  withRepo(files, (dir) => {
    const found = check(dir);
    assert.equal(found.status, 0, found.out);
  });
});

test("scans every extension and skips nested dist, node_modules and untracked files", () => {
  const hit = `${WORD}.get(a, b);\n`;
  const scanned = ["a.ts", "a.mts", "a.cts", "a.tsx", "a.js", "a.mjs", "a.cjs"];
  const skipped = [
    "dist/x.js",
    "pkg/dist/x.js",
    "a/b/dist/c/x.js",
    "node_modules/x.js",
    "pkg/node_modules/y/x.js",
    "notes.md",
  ];
  const files = Object.fromEntries([...scanned, ...skipped, "untracked.ts"].map((f) => [f, hit]));
  withRepo(
    files,
    (dir) => {
      const found = check(dir);
      assert.equal(found.status, 1);
      for (const file of scanned) assert.match(found.out, new RegExp(`${file}:1`), file);
      for (const file of skipped) assert.ok(!found.out.includes(file), file);
      assert.ok(!found.out.includes("untracked.ts"));
    },
    [...scanned, ...skipped],
  );
});

test("reports a planted global in the wasm-factory glue folder", () => {
  withRepo(
    { "scripts/fixtures/wasm-factory/glue.js": `const a = 1;\nconst b = ${WORD}.set(a, "k", 1);\n` },
    (dir) => {
      const found = check(dir);
      assert.equal(found.status, 1);
      assert.match(found.out, /scripts\/fixtures\/wasm-factory\/glue\.js:2/);
    },
  );
});

test("the committed wasm-factory glue holds no banned global", () => {
  for (const file of ["dev-physics2d.js", "release-light.js"]) {
    const rel = `scripts/fixtures/wasm-factory/${file}`;
    const lines = findLines(readFileSync(join(repoRoot, rel), "utf8"), rel);
    assert.deepEqual(lines, [], rel);
  }
});

test("the rust sources hold no js_sys reflection call and no cast", () => {
  const result = spawnSync("git", ["grep", "-n", "-F", `js_sys::${WORD}`, "--", "crates/"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(result.stdout, "");
  const errors = readFileSync(join(repoRoot, "crates/gwen-core/src/bindings/js_error.rs"), "utf8");
  assert.ok(!errors.includes("unchecked_into"));
  assert.ok(!errors.includes("dyn_into"));
});

test("the locks and the golden list no set import of the old reflection call", () => {
  const files = [
    "scripts/wasm-interface/light.lock.json",
    "scripts/wasm-interface/physics2d.lock.json",
    "scripts/wasm-interface/physics3d.lock.json",
    "scripts/wasm-factory.golden.json",
  ];
  for (const file of files) {
    const text = readFileSync(join(repoRoot, file), "utf8");
    assert.ok(!text.includes("__wbg_set_8ee2d34facb8466e"), file);
  }
});

test("passes on the repo tree", () => {
  const found = check();
  assert.equal(found.status, 0, found.out);
});

test("lint registers the check", async () => {
  const { checks } = await import("./repo-checks.mjs");
  assert.ok(checks.includes("node scripts/no-reflect.mjs --check"));
});

test("scope files hold no literal banned word", () => {
  for (const file of ["no-reflect.mjs", "no-reflect.test.mjs", "repo-checks.mjs"]) {
    const path = join(repoRoot, "scripts", file);
    assert.ok(existsSync(path), `${file} exists`);
    const text = readFileSync(path, "utf8");
    assert.ok(!text.includes(WORD), file);
  }
});
