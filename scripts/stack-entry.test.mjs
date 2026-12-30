import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const stack = join(dirname(fileURLToPath(import.meta.url)), "stack");
const scripts = ["registry.mjs", "pack.mjs", "one-copy.mjs", "version.mjs"];

/**
 * @param {string[]} args
 * @returns {{ status: number | null, stdout: string, stderr: string }}
 */
function node(args) {
  const run = spawnSync(process.execPath, args, { encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

test("each stack script run through a symbolic link fails like its real path, and an import runs nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "stack-entry-"));
  try {
    for (const name of scripts) {
      // `--bogus` is refused by the argument parser: no network and no registry.
      const real = node([join(stack, name), "--bogus"]);
      assert.notEqual(real.status, 0, name);
      assert.match(real.stderr, /INVALID_ARG:? --bogus/, name);
      const link = join(dir, name);
      symlinkSync(join(stack, name), link);
      assert.deepEqual(node([link, "--bogus"]), real, name);

      const load = `import(${JSON.stringify(pathToFileURL(join(stack, name)).href)})`;
      const nothing = { status: 0, stdout: "", stderr: "" };
      assert.deepEqual(node(["-e", load]), nothing, name);
      // An argument of the `-e` code lands in argv[1] and need not be a file.
      assert.deepEqual(node(["-e", load, "no-such-file"]), nothing, name);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
