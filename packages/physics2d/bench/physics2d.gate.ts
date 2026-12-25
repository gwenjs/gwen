/**
 * @module physics2d.gate
 * Compares the real 2D physics measures with `physics-perf-thresholds.json`.
 * Run by `bench:ci` through `gate.config.ts`; needs Cargo.
 */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { beforeAll, describe, expect, it } from "vitest";

import { runNativeSolverBench } from "./native-solver";
import { evaluatePerfGate, readSolverBench, readTilemapBench } from "./perf-score";
import type { PerfPayload } from "./perf-score";
import thresholds from "./physics-perf-thresholds.json";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Runs the tilemap bench in a fresh temp directory and returns its raw JSON. */
async function runTilemapBench(): Promise<unknown> {
  const dir = await mkdtemp(path.join(tmpdir(), "gwen-physics2d-gate-"));
  try {
    const output = path.join(dir, "tilemap.json");
    await promisify(execFile)(
      "pnpm",
      [
        "exec",
        "vitest",
        "bench",
        "--run",
        "--no-file-parallelism",
        "--outputJson",
        output,
        "bench/tilemap.bench.ts",
      ],
      { cwd: packageRoot, maxBuffer: 16 * 1024 * 1024 },
    );
    return JSON.parse(await readFile(output, "utf8"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe("physics2d perf gate", () => {
  let payload: PerfPayload;

  beforeAll(async () => {
    // One after the other: two timed runs must not share the runner.
    const solver = readSolverBench(JSON.parse(await runNativeSolverBench()));
    const tilemap = readTilemapBench(await runTilemapBench());
    payload = { solver, tilemap };
  }, 600_000);

  it("every physics2d measure is under its limit", () => {
    const report = evaluatePerfGate(payload, thresholds);
    process.stdout.write(`${report.lines.join("\n")}\n`);

    expect(report.failures, report.failures.join("\n")).toEqual([]);
  });

  it("a limit below the measure turns the gate red and names it", () => {
    const name = "tilemapBuildMs";
    const measured = evaluatePerfGate(payload, thresholds).metrics[name]?.value ?? 0;
    expect(measured).toBeGreaterThan(0);

    const limit = measured / 2;
    const report = evaluatePerfGate(payload, {
      ...thresholds,
      metrics: { ...thresholds.metrics, [name]: { max: limit, weight: 2 } },
    });

    expect(report.failures).toContain(`gate ${name}: ${measured.toFixed(6)} <= ${limit} ms red`);
  });
});
