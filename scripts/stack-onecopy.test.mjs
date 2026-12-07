import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const counter = join(repoRoot, "scripts/stack/count-copies.mjs");
const ranges = readFileSync(
  join(repoRoot, "packages/schema/src/framework-ranges.generated.ts"),
  "utf8",
);
const frameworkPackages = [...ranges.matchAll(/"(@gwenjs\/[^"]+)":/g)].map((match) => match[1]);

/**
 * @param {string} root
 * @param {string} hash
 * @param {string} name
 */
function place(root, hash, name) {
  const [scope, pkg] = name.split("/");
  const dir = join(root, "node_modules", ".pnpm", hash, "node_modules", scope, pkg);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name })}\n`);
}

/**
 * @param {string} root
 */
function runCounter(root) {
  return spawnSync(process.execPath, [counter, root], { encoding: "utf8" });
}

test("counter exits 0 with one copy each", () => {
  const root = mkdtempSync(join(tmpdir(), "gwen-copies-"));
  try {
    for (const name of frameworkPackages) {
      place(root, `${name.replace("/", "+")}@1.0.0`, name);
    }
    const result = runCounter(root);
    assert.equal(result.status, 0, `${result.stderr}${result.stdout}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("counter names a package present twice", () => {
  const root = mkdtempSync(join(tmpdir(), "gwen-copies-"));
  const doubled = "@gwenjs/core";
  try {
    for (const name of frameworkPackages) {
      place(root, `${name.replace("/", "+")}@1.0.0`, name);
    }
    place(root, "@gwenjs+core@1.0.0_extra", doubled);
    const result = runCounter(root);
    assert.equal(result.status, 1);
    assert.equal(result.stderr.includes(doubled), true, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("counter counts one version in two peer-hash dirs twice", () => {
  const root = mkdtempSync(join(tmpdir(), "gwen-copies-"));
  const doubled = "@gwenjs/core";
  try {
    for (const name of frameworkPackages) {
      if (name === doubled) continue;
      place(root, `${name.replace("/", "+")}@1.0.0`, name);
    }
    place(root, "@gwenjs+core@1.0.0", doubled);
    place(root, "@gwenjs+core@1.0.0_@gwenjs+kit@1.0.0", doubled);
    const result = runCounter(root);
    assert.equal(result.status, 1);
    assert.equal(result.stderr.includes(doubled), true, result.stderr);
    assert.equal(result.stderr.includes("2"), true, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("counter fails with no framework package", () => {
  const root = mkdtempSync(join(tmpdir(), "gwen-copies-"));
  try {
    mkdirSync(join(root, "node_modules", ".pnpm"), { recursive: true });
    const result = runCounter(root);
    assert.equal(result.status, 1);
    assert.equal(result.stderr.includes("no framework package"), true, result.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * @param {string} id
 */
function jobBlock(id) {
  const yaml = readFileSync(join(repoRoot, ".github/workflows/ci.yml"), "utf8");
  const lines = yaml.split(/\r?\n/);
  const start = lines.indexOf(`  ${id}:`);
  if (start === -1) return "";
  let end = start + 1;
  while (
    end < lines.length &&
    !/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[end] ?? "") &&
    !/^\S/.test(lines[end] ?? "")
  ) {
    end += 1;
  }
  return lines.slice(start, end).join("\n");
}

test("job Stack one copy needs stack-pack, stack filter, ci-status", () => {
  const job = jobBlock("stack-one-copy");
  assert.match(job, /^ {4}name: Stack one copy$/m);
  assert.match(job, /^ {4}needs: \[changes, stack-pack\]$/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.stack == 'true'$/m);
  assert.match(
    job,
    /name: Pack the second stamp\n\s+run: node scripts\/stack\/one-copy\.mjs --earlier stack --out stack-later/,
  );
  const status = jobBlock("ci-status");
  assert.match(status, /needs: \[[^\]]*\bstack-one-copy\b/);
  assert.match(status, /needs\['stack-one-copy'\]\.result/);
  assert.match(jobBlock("stack-pack"), /run: node scripts\/stack\/pack\.mjs --out stack\n/);
});
