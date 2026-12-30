import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(repo, "scripts", "no-plugin-names.mjs");

/**
 * Runs the scan on a tree made of `files` (path -> text), then removes the tree.
 * @param {Record<string, string>} files
 * @returns {{ status: number | null, stdout: string }}
 */
function scan(files) {
  const root = mkdtempSync(join(tmpdir(), "no-plugin-names-"));
  try {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    const run = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
    return { status: run.status, stdout: run.stdout };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("fails on a framework source naming @gwenjs/renderer-html", () => {
  const out = scan({
    "packages/kit/src/a.ts": 'export const x = 1;\nimport "@gwenjs/renderer-html";\n',
  });
  assert.equal(out.status, 1);
  assert.equal(out.stdout, "packages/kit/src/a.ts:2\n");
});

test("fails on a service key in code and passes on one in a comment", () => {
  const code = scan({
    "packages/kit/src/a.ts": 'const a = 1;\nconst k = "renderer:html";\nconst b = "audio";\n',
  });
  assert.equal(code.status, 1);
  assert.equal(code.stdout, "packages/kit/src/a.ts:2\npackages/kit/src/a.ts:3\n");
  const comment = scan({
    "packages/kit/src/a.ts":
      '// the "renderer:html" key and "audio"\n/**\n * "input" | "assets"\n */\nconst a = 1;\n',
  });
  assert.equal(comment.status, 0);
  assert.equal(comment.stdout, "");
});

test("fails on camera3d named in a comment", () => {
  const out = scan({ "packages/kit/src/a.ts": "const a = 1;\n// shared with camera3d\n" });
  assert.equal(out.status, 1);
  assert.equal(out.stdout, "packages/kit/src/a.ts:2\n");
});

test("passes on schema/src", () => {
  const out = scan({
    "packages/schema/src/a.ts": 'import "@gwenjs/renderer-html";\nconst k = "renderer:html";\n',
  });
  assert.equal(out.status, 0);
  assert.equal(out.stdout, "");
});

test("reports file:line", () => {
  const out = scan({
    "packages/a/src/x.ts": "const a = 1;\n",
    "packages/a/src/deep/y.ts": "\n\n// camera2d\n",
    "packages/b/src/z.ts": 'import "@gwenjs/input";\n',
  });
  assert.equal(out.status, 1);
  assert.deepEqual(out.stdout.split("\n").filter(Boolean).sort(), [
    "packages/a/src/deep/y.ts:3",
    "packages/b/src/z.ts:1",
  ]);
});

test("refuses the sprite package and passes the word sprite", () => {
  const out = scan({
    "packages/kit/src/a.ts":
      'export const x = 1;\nimport "@gwenjs/sprite";\n// see @gwenjs/sprite\n',
    "packages/kit/src/b.ts":
      '// a sprite sheet\nconst spriteCount = 1;\nconst kind = "sprite";\nimport "@gwenjs/sprite-sheet";\n',
  });
  assert.equal(out.stdout, "packages/kit/src/a.ts:2\npackages/kit/src/a.ts:3\n");
  assert.equal(out.status, 1);
});

test("refuses the platformer-2d kit and passes the word platformer", () => {
  const out = scan({
    "packages/kit/src/a.ts":
      'export const x = 1;\nimport "@gwenjs/platformer-2d";\n// see @gwenjs/platformer-2d\n',
    "packages/kit/src/b.ts":
      '// a platformer\nconst kind = "platformer";\nimport "@gwenjs/platformer-2d-extra";\n',
  });
  assert.equal(out.stdout, "packages/kit/src/a.ts:2\npackages/kit/src/a.ts:3\n");
  assert.equal(out.status, 1);
});

test("refuses the canvas renderer and its service key, and passes renderer-core and the word canvas", () => {
  const out = scan({
    "packages/kit/src/a.ts":
      'export const x = 1;\nimport "@gwenjs/renderer-canvas";\n// see @gwenjs/renderer-canvas\nconst k = "renderer:canvas";\n',
    "packages/kit/src/b.ts":
      '// the "renderer:canvas" key\nimport "@gwenjs/renderer-core";\nconst canvas = "canvas";\n',
  });
  assert.equal(
    out.stdout,
    "packages/kit/src/a.ts:2\npackages/kit/src/a.ts:3\npackages/kit/src/a.ts:4\n",
  );
  assert.equal(out.status, 1);
});

test("passes on the real tree", () => {
  const run = spawnSync(process.execPath, [script], { cwd: repo, encoding: "utf8" });
  assert.equal(run.stdout, "");
  assert.equal(run.status, 0);
});
