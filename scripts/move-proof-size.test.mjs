import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { isProductionPath, isTestPath } from "./move-proof.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const MAX_CODE_LINES = 500;
const HERE = new URL(".", import.meta.url).pathname;
const proofFiles = readdirSync(HERE)
  .filter((name) => /^move-proof.*\.mjs$/.test(name) && !name.endsWith(".test.mjs"))
  .sort()
  .map((name) => join(HERE, name));
// A code line is not blank and does not start with `//`, `/*` or `*`.
const codeLines = (text) =>
  text.split("\n").filter((line) => {
    const code = line.trim();
    return code !== "" && !code.startsWith("//") && !code.startsWith("/*") && !code.startsWith("*");
  }).length;
const oversized = (paths) =>
  paths
    .map((path) => ({ path, count: codeLines(readFileSync(path, "utf8")) }))
    .filter((file) => file.count > MAX_CODE_LINES);
const describe = (files) =>
  files.map((file) => `${file.path}: ${file.count} code lines, max ${MAX_CODE_LINES}`).join("\n");
const importsOf = (source) => [...source.matchAll(/from\s+"(\.\/[^"]+)"/g)].map((m) => m[1]);

test("the dependency check imports no rule of the proof", () => {
  for (const name of ["arch-check.mjs", "arch-spread.mjs", "arch-map.mjs"]) {
    const imports = importsOf(read(name));
    assert.ok(
      imports.includes("./move-proof-paths.mjs"),
      `${name} must import ./move-proof-paths.mjs`,
    );
    assert.ok(!imports.includes("./move-proof.mjs"), `${name} must not import ./move-proof.mjs`);
  }
});

test("the path helpers are one function not a copy", async () => {
  const paths = await import("./move-proof-paths.mjs").catch(() => null);
  assert.equal(paths?.isProductionPath, isProductionPath);
  assert.equal(paths?.isTestPath, isTestPath);
});

test("every file of the proof is at or under 500 code lines", () => {
  const names = proofFiles.map((path) => path.slice(HERE.length));
  assert.deepEqual(oversized(proofFiles), [], describe(oversized(proofFiles)));
  assert.ok(
    names.includes("move-proof-rust.mjs"),
    `move-proof-rust.mjs is not in ${names.join(", ")}`,
  );
  assert.ok(
    names.includes("move-proof-fixtures.mjs"),
    `move-proof-fixtures.mjs is not in ${names.join(", ")}`,
  );
  assert.ok(!names.some((name) => name.endsWith(".test.mjs")));
});

test("a file with 501 code lines is named with its count", () => {
  const dir = mkdtempSync(join(tmpdir(), "move-proof-size-"));
  try {
    const filler = ["", "// a comment", "/* a block", " * its body", " */"];
    const code = (count) => Array.from({ length: count }, (_, i) => `const v${i} = ${i};`);
    const file = join(dir, "probe.mjs");
    writeFileSync(file, [...filler, ...code(MAX_CODE_LINES), ...filler].join("\n"));
    assert.deepEqual(oversized([...proofFiles, file]), []);
    writeFileSync(file, [...filler, ...code(MAX_CODE_LINES + 1), ...filler].join("\n"));
    const list = oversized([...proofFiles, file]);
    assert.deepEqual(list, [{ path: file, count: 501 }]);
    assert.ok(describe(list).includes(file) && describe(list).includes("501"));
    const empty = join(dir, "empty.mjs");
    writeFileSync(empty, "");
    assert.equal(codeLines(readFileSync(empty, "utf8")), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the Rust rules live in move-proof-rust.mjs", async () => {
  const names = [
    "baseLinesOf",
    "acceptRustImpls",
    "acceptRustMods",
    "releaseTwins",
    "acceptRustUses",
    "acceptCfgLines",
  ];
  const rust = await import("./move-proof-rust.mjs").catch(() => null);
  assert.deepEqual(Object.keys(rust ?? {}).sort(), [...names].sort());
  const source = read("move-proof.mjs");
  for (const name of names) {
    assert.ok(
      source.includes(`import { ${name} } from "./move-proof-rust.mjs";`),
      `${name} is not imported`,
    );
    assert.ok(!new RegExp(`function ${name}\\(`).test(source), `${name} is still defined`);
  }
});
