import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "wasm-repro.mjs");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * Run `fn` with two empty directories, always removed.
 * @param {(a: string, b: string) => void} fn
 */
function withTrees(fn) {
  const base = mkdtempSync(join(tmpdir(), "wasm-repro-"));
  try {
    const a = join(base, "a");
    const b = join(base, "b");
    mkdirSync(a);
    mkdirSync(b);
    fn(a, b);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

function put(dir, rel, bytes) {
  const file = join(dir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
}

function run(a, b) {
  const done = spawnSync(process.execPath, [script, a, b], { encoding: "utf8" });
  return { status: done.status, stdout: done.stdout, stderr: done.stderr };
}

test("identical trees pass and print one sha256 line per wasm", () => {
  withTrees((a, b) => {
    const core = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 7]);
    const bvh = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 42]);
    for (const dir of [a, b]) {
      put(dir, "gwen_core_bg.wasm", core);
      put(dir, "bvh/bvh_bg.wasm", bvh);
    }
    const done = run(a, b);
    assert.equal(done.status, 0, done.stderr);
    const lines = done.stdout.split("\n").filter((line) => line !== "");
    assert.deepEqual(lines.toSorted(), [
      `[WASM REPRO] bvh/bvh_bg.wasm: ${sha256(bvh)}`,
      `[WASM REPRO] gwen_core_bg.wasm: ${sha256(core)}`,
    ]);
  });
});

test("one changed byte fails and prints both sha256", () => {
  withTrees((a, b) => {
    const one = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 1]);
    const two = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 2]);
    put(a, "sub/m.wasm", one);
    put(b, "sub/m.wasm", two);
    const done = run(a, b);
    assert.equal(done.status, 1);
    assert.ok(
      done.stdout.includes(`[WASM REPRO] sub/m.wasm: ${sha256(one)} ≠ ${sha256(two)}\n`),
      done.stdout,
    );
  });
});

test("a missing file fails and is named", () => {
  withTrees((a, b) => {
    const same = Buffer.from([1, 2, 3]);
    put(a, "both.wasm", same);
    put(b, "both.wasm", same);
    put(a, "only-a.wasm", same);
    const left = run(a, b);
    assert.ok((left.stdout + left.stderr).includes("only-a.wasm"), left.stdout + left.stderr);
    assert.equal(left.status, 1);
    rmSync(join(a, "only-a.wasm"));
    put(b, "only-b.wasm", same);
    const right = run(a, b);
    assert.ok((right.stdout + right.stderr).includes("only-b.wasm"), right.stdout + right.stderr);
    assert.equal(right.status, 1);
  });
});

test("an empty tree or a missing directory fails and is named", () => {
  withTrees((a, b) => {
    const empty = run(a, b);
    assert.ok((empty.stdout + empty.stderr).includes(a), empty.stdout + empty.stderr);
    assert.equal(empty.status, 1);

    put(a, "notes.txt", "x");
    put(b, "notes.txt", "x");
    const none = run(a, b);
    assert.ok((none.stdout + none.stderr).includes(a), none.stdout + none.stderr);
    assert.equal(none.status, 1);

    put(a, "m.wasm", Buffer.from([1]));
    put(b, "m.wasm", Buffer.from([1]));
    const absent = join(b, "does-not-exist");
    const missing = run(a, absent);
    assert.ok((missing.stdout + missing.stderr).includes(absent), missing.stdout + missing.stderr);
    assert.equal(missing.status, 1);
  });
});

test("a differing non-wasm file is ignored", () => {
  withTrees((a, b) => {
    const same = Buffer.from([0, 97, 115, 109]);
    put(a, "m.wasm", same);
    put(b, "m.wasm", same);
    put(a, "toolchain.json", '{"zlib":1}');
    put(b, "toolchain.json", '{"zlib":2}');
    put(a, "only-a.json", "{}");
    const done = run(a, b);
    assert.equal(done.status, 0, done.stderr);
    assert.equal(done.stdout, `[WASM REPRO] m.wasm: ${sha256(same)}\n`);
  });
});
