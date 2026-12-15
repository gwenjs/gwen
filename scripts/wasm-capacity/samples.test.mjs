import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

test("summarize gives per-chunk ms per room and their minimum", async () => {
  const mod = await import("./samples.mjs").catch(() => null);
  assert.equal(typeof mod?.summarize, "function", "samples.mjs must export summarize");
  const result = mod.summarize([100, 200, 300, 400, 500], 200);
  assert.deepEqual(result.ms_samples, [0.5, 1, 1.5, 2, 2.5]);
  assert.equal(result.ms_per_room, 0.5);
});

test("start2 run from the gate.sh work dir prints 5 samples and their minimum", () => {
  const gate = readFileSync(join(here, "gate.sh"), "utf8");
  const copied = /for s in ([\w. ]+); do\s+cp "\$HERE\/\$s"/.exec(gate)?.[1]?.split(" ") ?? [];
  assert.ok(copied.includes("start2.mjs"), "gate.sh copy loop must list start2.mjs");
  const dir = mkdtempSync(join(tmpdir(), "wasm-capacity-start-"));
  try {
    for (const file of copied) cpSync(join(here, file), join(dir, file));
    writeFileSync(join(dir, "package.json"), '{"type":"module"}\n');
    mkdirSync(join(dir, "light"));
    writeFileSync(
      join(dir, "light", "gwen_core_factory.js"),
      [
        "export function createGlue() {",
        "  return {",
        "    initSync: () => ({ memory: { buffer: { byteLength: 0 } } }),",
        "    Engine: class {},",
        "  };",
        "}",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "light", "gwen_core_bg.wasm"),
      Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
    );
    const result = spawnSync(process.execPath, ["start2.mjs", "light", "50"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const row = JSON.parse(result.stdout);
    assert.equal(row.N, 50);
    assert.equal(row.ms_samples?.length, 5);
    assert.equal(row.ms_per_room, Math.min(...row.ms_samples));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
