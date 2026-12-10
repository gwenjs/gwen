import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findViolations } from "./arch-check.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SPEC = "@gwenjs/vite";
const IMPORT = `import { gwen } from "${SPEC}";\n`;

function git(cwd, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}

function withRepo(files, fn) {
  const dir = join(
    tmpdir(),
    `arch-physics-vite-${process.pid}-${Math.random().toString(16).slice(2)}`,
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

function manifest(id) {
  return [
    `packages/${id.slice("@gwenjs/".length)}/package.json`,
    `${JSON.stringify({ name: id })}\n`,
  ];
}

test("A1 physics src import of @gwenjs/vite is a violation, tests import is not", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const ids = ["@gwenjs/physics2d", "@gwenjs/physics3d", "@gwenjs/vite"];
  for (const from of ["@gwenjs/physics2d", "@gwenjs/physics3d"]) {
    const dir = from.slice("@gwenjs/".length);
    const hit = `packages/${dir}/src/fixture.ts`;
    const quiet = `packages/${dir}/tests/fixture.ts`;
    const files = {
      ...Object.fromEntries(ids.map(manifest)),
      [hit]: IMPORT,
      [quiet]: IMPORT,
    };
    withRepo(files, (repo) => {
      const found = findViolations(map, repo).filter((item) => item.to === SPEC);
      assert.deepEqual(
        found.map((item) => `${item.rule} ${item.file}`),
        [`forbidden-specifier:${from}:vite ${hit}`],
      );
    });
  }
});
