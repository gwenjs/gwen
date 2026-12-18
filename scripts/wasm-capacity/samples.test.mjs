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

test("start2 samples ABAB with released rooms then retains N rooms for rss", () => {
  const gate = readFileSync(join(here, "gate.sh"), "utf8");
  const copied = /for s in ([\w. ]+); do\s+cp "\$HERE\/\$s"/.exec(gate)?.[1]?.split(" ") ?? [];
  const dir = mkdtempSync(join(tmpdir(), "wasm-capacity-abab-"));
  try {
    for (const file of copied) cpSync(join(here, file), join(dir, file));
    writeFileSync(join(dir, "package.json"), '{"type":"module"}\n');
    mkdirSync(join(dir, "light"));
    // The stub logs one "ref" per WebAssembly.Memory built after load (the reference run),
    // one "room" per Engine and one "free" per released Engine, and dumps the log at exit.
    writeFileSync(
      join(dir, "light", "gwen_core_factory.js"),
      [
        'import { writeFileSync } from "node:fs";',
        'import { dirname, join } from "node:path";',
        'import { fileURLToPath } from "node:url";',
        "const log = [];",
        "const Real = globalThis.WebAssembly.Memory;",
        "globalThis.WebAssembly.Memory = class extends Real {",
        "  constructor(...args) {",
        "    super(...args);",
        '    log.push("ref");',
        "  }",
        "};",
        'process.on("exit", () => {',
        '  writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "log.json"), JSON.stringify(log));',
        "});",
        "export function createGlue() {",
        "  return {",
        "    initSync: () => ({ memory: { buffer: { byteLength: 2097152 } } }),",
        "    Engine: class {",
        "      constructor() {",
        '        log.push("room");',
        "      }",
        "      free() {",
        '        log.push("free");',
        "      }",
        "    },",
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
    const log = JSON.parse(readFileSync(join(dir, "log.json"), "utf8"));
    const events = log.filter((entry) => entry !== "free");
    const chunk = ["ref", ...Array(10).fill("room")];
    assert.deepEqual(events, [
      ...chunk,
      ...chunk,
      ...chunk,
      ...chunk,
      ...chunk,
      ...Array(50).fill("room"),
    ]);
    // Sampling phase: live Engines never above roomsPerChunk. Retention phase: all 50 stay live.
    let live = 0;
    let rooms = 0;
    let maxLiveWhileSampling = 0;
    for (const entry of log) {
      if (entry === "room") {
        live += 1;
        rooms += 1;
        if (rooms <= 50) maxLiveWhileSampling = Math.max(maxLiveWhileSampling, live);
      }
      if (entry === "free") live -= 1;
    }
    assert.ok(maxLiveWhileSampling <= 10, `live Engines while sampling: ${maxLiveWhileSampling}`);
    assert.equal(live, 50);
    assert.equal(row.ref_samples?.length, 5);
    assert.ok(row.ref_samples.every((v) => typeof v === "number" && Number.isFinite(v) && v > 0));
    assert.equal(row.ms_samples?.length, 5);
    // Only the 50 retained rooms count: 2 MiB each. Summing the sampled rooms too would give 4.
    assert.equal(row.linear_mem_per_room_mib, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
