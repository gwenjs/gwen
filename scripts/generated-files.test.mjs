import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checks } from "./repo-checks.mjs";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repo, "scripts/generated-files.mjs");
const RANGES = "packages/schema/src/framework-ranges.generated.ts";
const MARK = "// @generated\n";
const LISTED = [
  "internals-docs/structure.md",
  "packages/app/public-api.snap.json",
  "packages/camera-core/public-api.snap.json",
  "packages/core/bench/fixtures/system-iteration.optimized.ts",
  "packages/core/public-api.snap.json",
  "packages/kit/public-api.snap.json",
  "packages/math/public-api.snap.json",
  "packages/physics-core/public-api.snap.json",
  "packages/physics2d/public-api.snap.json",
  "packages/physics3d-fracture/public-api.snap.json",
  "packages/physics3d/public-api.snap.json",
  "packages/plugin-conformance/public-api.snap.json",
  "packages/plugin-conformance/src/framework-entries.generated.ts",
  "packages/renderer-core/public-api.snap.json",
  "packages/schema/public-api.snap.json",
  "packages/schema/src/framework-ranges.generated.ts",
  "packages/vite/public-api.snap.json",
  "scripts/wasm-factory.golden.json",
];
const needsTypescript = {
  skip:
    process.env.GITHUB_JOB === "agent-hygiene"
      ? "the agent-hygiene job has no node_modules"
      : false,
};
function gitEnv(extra = {}) {
  /** @type {Record<string, string | undefined>} */
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("GIT_")) continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}
function run(args, cwd = repo) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: "utf8",
    env: gitEnv(),
  });
}
function initRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "generated-files-"));
  const env = gitEnv();
  const git = (args) => {
    const result = spawnSync("git", args, { cwd: dir, env, encoding: "utf8" });
    if (result.status !== 0) throw new Error(`${args.join(" ")}\n${result.stderr}`);
  };
  git(["init", "-b", "main"]);
  git(["config", "user.email", "generated@example.com"]);
  git(["config", "user.name", "generated"]);
  git(["config", "commit.gpgsign", "false"]);
  git(["config", "core.hooksPath", "/dev/null"]);
  return {
    dir,
    commit(message) {
      git(["add", "-A"]);
      git(["commit", "-m", message]);
    },
  };
}
test("the real repository has no mark error", () => {
  const result = run(["--marks"]);
  assert.equal(result.status, 0, result.stderr);
});
test("a listed JSON file without header passes", () => {
  const repoDir = initRepo();
  try {
    writeFileSync(path.join(repoDir.dir, ".gitattributes"), "data.json generated\n");
    writeFileSync(path.join(repoDir.dir, "data.json"), "{}\n");
    repoDir.commit("add");
    const result = run(["--marks", "--root", repoDir.dir]);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(repoDir.dir, { recursive: true, force: true });
  }
});
test("removing one list entry fails the mark check", () => {
  const repoDir = initRepo();
  try {
    writeFileSync(path.join(repoDir.dir, ".gitattributes"), "out.ts generated\n");
    writeFileSync(path.join(repoDir.dir, "out.ts"), `${MARK}export const a = 1;\n`);
    repoDir.commit("add");
    const listed = run(["--marks", "--root", repoDir.dir]);
    assert.equal(listed.status, 0, listed.stderr);
    writeFileSync(path.join(repoDir.dir, ".gitattributes"), "");
    repoDir.commit("remove");
    const result = run(["--marks", "--root", repoDir.dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /out\.ts/);
  } finally {
    rmSync(repoDir.dir, { recursive: true, force: true });
  }
});
test("a listed file without the header fails", () => {
  const repoDir = initRepo();
  try {
    writeFileSync(path.join(repoDir.dir, ".gitattributes"), "out.ts generated\n");
    writeFileSync(path.join(repoDir.dir, "out.ts"), "export const a = 1;\n");
    repoDir.commit("add");
    const result = run(["--marks", "--root", repoDir.dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /out\.ts/);
  } finally {
    rmSync(repoDir.dir, { recursive: true, force: true });
  }
});
test("a header on line 3 is an error", () => {
  const repoDir = initRepo();
  try {
    writeFileSync(path.join(repoDir.dir, ".gitattributes"), "out.ts generated\n");
    writeFileSync(
      path.join(repoDir.dir, "out.ts"),
      `export const a = 1;\nexport const b = 2;\n${MARK}`,
    );
    repoDir.commit("add");
    const result = run(["--marks", "--root", repoDir.dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /out\.ts/);
  } finally {
    rmSync(repoDir.dir, { recursive: true, force: true });
  }
});
test("an unlisted file with the header fails", () => {
  const repoDir = initRepo();
  try {
    writeFileSync(path.join(repoDir.dir, "out.ts"), `${MARK}export const a = 1;\n`);
    repoDir.commit("add");
    const result = run(["--marks", "--root", repoDir.dir]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /out\.ts/);
  } finally {
    rmSync(repoDir.dir, { recursive: true, force: true });
  }
});
test("a string with the sentence and a Cargo.lock line 1 pass", () => {
  const repoDir = initRepo();
  try {
    const sentence = "Generated by scripts/generate-framework-ranges.mjs from inputs. Do not edit.";
    writeFileSync(
      path.join(repoDir.dir, "note.ts"),
      `export const text = ${JSON.stringify(sentence)};\n`,
    );
    writeFileSync(
      path.join(repoDir.dir, "Cargo.lock"),
      "# This file is automatically @generated by Cargo.\nversion = 4\n",
    );
    repoDir.commit("add");
    const result = run(["--marks", "--root", repoDir.dir]);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(repoDir.dir, { recursive: true, force: true });
  }
});
function copyRanges(dir) {
  for (const rel of [".release-please-manifest.json", "release-please-config.json", RANGES]) {
    const to = path.join(dir, rel);
    mkdirSync(path.dirname(to), { recursive: true });
    cpSync(path.join(repo, rel), to);
  }
  return path.join(dir, RANGES);
}
test("check exits 1 after one changed character and names file and command", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "generated-check-"));
  try {
    const file = copyRanges(dir);
    const before = readFileSync(file, "utf8");
    const mutated = `${before.slice(0, 10)}X${before.slice(11)}`;
    writeFileSync(file, mutated);
    const result = run(["--root", dir, "--only", "ranges", "--check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /framework-ranges\.generated\.ts/);
    assert.match(result.stderr ?? "", /node scripts\/generated-files\.mjs --write/);
    assert.equal(readFileSync(file, "utf8"), mutated);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("check exits 1 when a generated file is missing", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "generated-missing-"));
  try {
    const file = copyRanges(dir);
    rmSync(file);
    const result = run(["--root", dir, "--only", "ranges", "--check"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr ?? "", /framework-ranges\.generated\.ts/);
    assert.match(result.stderr ?? "", /node scripts\/generated-files\.mjs --write/);
    assert.equal(existsSync(file), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("generatedPaths returns the listed paths", () => {
  const probe = `
    import { generatedPaths } from ${JSON.stringify(script)};
    const listed = generatedPaths(${JSON.stringify(repo)}, ${JSON.stringify([...LISTED, "README.md"])});
    process.stdout.write(JSON.stringify(listed));
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
    cwd: repo,
    encoding: "utf8",
    env: gitEnv(),
  });
  let listed = [];
  try {
    listed = JSON.parse(result.stdout);
  } catch {
    listed = [];
  }
  assert.deepEqual(listed, LISTED, result.stderr);
});
function porcelain() {
  const result = spawnSync("git", ["status", "--porcelain"], {
    cwd: repo,
    encoding: "utf8",
    env: gitEnv(),
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
test("write on a clean checkout changes nothing", needsTypescript, () => {
  const before = porcelain();
  const first = run(["--write"]);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(porcelain(), before);
  const second = run(["--write"]);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(porcelain(), before);
});
function copyInputs(dest) {
  for (const rel of [".release-please-manifest.json", "release-please-config.json"]) {
    cpSync(path.join(repo, rel), path.join(dest, rel));
  }
  const packages = path.join(repo, "packages");
  for (const name of readdirSync(packages)) {
    const abs = path.join(packages, name);
    if (!statSync(abs).isDirectory()) continue;
    const snap = `packages/${name}/public-api.snap.json`;
    if (existsSync(path.join(repo, snap))) {
      const to = path.join(dest, snap);
      mkdirSync(path.dirname(to), { recursive: true });
      cpSync(path.join(repo, snap), to);
    }
    const src = path.join(abs, "src");
    if (!existsSync(src)) continue;
    cpSync(src, path.join(dest, "packages", name, "src"), {
      recursive: true,
      filter: (item) => {
        const rel = item.split(path.sep).join("/");
        return (
          !rel.split("/").some((part) => part === "node_modules" || part === "dist") &&
          !rel.endsWith(".wasm")
        );
      },
    });
  }
}
function buildArtifacts(dir) {
  /** @type {string[]} */
  const found = [];
  const walk = (abs, rel) => {
    for (const name of readdirSync(abs)) {
      const next = rel === "" ? name : `${rel}/${name}`;
      const full = path.join(abs, name);
      if (statSync(full).isDirectory()) {
        if (name === "dist") found.push(next);
        else walk(full, next);
      } else if (name.endsWith(".wasm")) found.push(next);
    }
  };
  walk(dir, "");
  return found;
}
test("check needs no WASM and no build output", needsTypescript, () => {
  const dir = mkdtempSync(path.join(tmpdir(), "generated-inputs-"));
  try {
    copyInputs(dir);
    assert.deepEqual(buildArtifacts(dir), []);
    const result = run(["--check", "--root", dir]);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("lint registers both checks", () => {
  assert.ok(checks.includes("node scripts/generated-files.mjs --marks"));
  assert.ok(checks.includes("node scripts/generated-files.mjs --check"));
});
test("the diff stays within 600 changed lines", () => {
  const result = spawnSync("git", ["diff", "--numstat", "86a9533a6..HEAD"], {
    cwd: repo,
    encoding: "utf8",
    env: gitEnv(),
  });
  assert.equal(result.status, 0, result.stderr);
  let changed = 0;
  for (const line of (result.stdout ?? "").split("\n")) {
    const [added, removed] = line.split("\t");
    const sum = Number(added) + Number(removed);
    if (Number.isFinite(sum)) changed += sum;
  }
  assert.ok(changed <= 600, `${changed} changed lines`);
});
