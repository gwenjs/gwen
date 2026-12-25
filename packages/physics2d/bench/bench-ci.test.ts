/**
 * @module bench-ci.test
 * Integration test that verifies the bench infrastructure is correctly wired.
 *
 * Checks that:
 * - Vitest bench config picks up all *.bench.ts files
 * - The perf-score module loads thresholds correctly
 * - All expected bench entry points exist
 *
 * This test runs in normal `vitest run` (no BENCH_SLOW required).
 */

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import unitConfig from "../vitest.config.ts";
import { evaluatePerfGate } from "./perf-score";
import type { PerfPayload, PerfThresholds } from "./perf-score";
import thresholds from "./physics-perf-thresholds.json";

const benchDir = path.resolve(fileURLToPath(new URL(".", import.meta.url)));

// ---------------------------------------------------------------------------
// Example limits
// ---------------------------------------------------------------------------

/** Limits for the hand-written payloads, not the real ones. */
const EXAMPLE_LIMITS: PerfThresholds = {
  version: 1,
  metrics: {
    solverHighStepP95Ms: { max: 10, weight: 3 },
    solverHighTunnelRate: { max: 0, weight: 4 },
    solverEsportStepP95Ms: { max: 12, weight: 2 },
    solverEsportTunnelRate: { max: 0, weight: 4 },
    tilemapBuildMs: { max: 1000, weight: 2 },
    tilemapPatchMs: { max: 120, weight: 2 },
  },
};

// ---------------------------------------------------------------------------
// CI measures
// ---------------------------------------------------------------------------

// Fastest and slowest value of each time printed by the physics2d gate in 18
// "Benchmarks" CI jobs of 2026-12-25, all green, in ms (#1872). The first eleven
// are the attempts of run 51819722071, the others are runs of other commits.
const CI_FASTEST = {
  solverHighStepP95Ms: 0.049,
  solverEsportStepP95Ms: 0.054,
  tilemapBuildMs: 0.670335,
  tilemapPatchMs: 0.007021,
};

const CI_SLOWEST = {
  solverHighStepP95Ms: 0.11,
  solverEsportStepP95Ms: 0.113,
  tilemapBuildMs: 1.128311,
  tilemapPatchMs: 0.012734,
};

/** A gate payload that holds these four times and no tunnelling. */
function measuredPayload(times: typeof CI_FASTEST): PerfPayload {
  return {
    solver: {
      scenario: "solver-presets",
      results: [
        { preset: "high", stepP95Ms: times.solverHighStepP95Ms, tunnelRate: 0 },
        { preset: "esport", stepP95Ms: times.solverEsportStepP95Ms, tunnelRate: 0 },
      ],
    },
    tilemap: { buildMs: times.tilemapBuildMs, patchMs: times.tilemapPatchMs },
  };
}

// ---------------------------------------------------------------------------
// Expected bench files
// ---------------------------------------------------------------------------

const EXPECTED_BENCH_FILES = [
  "tilemap.bench.ts",
  "helpers.bench.ts",
  "integration.bench.ts",
] as const;

const EXPECTED_TEST_FILES = [
  "perf-gate.test.ts",
  "solver.test.ts",
  "bundle-size.test.ts",
  "bench-ci.test.ts",
  "timing-gate.test.ts",
] as const;

describe("bench infrastructure", () => {
  it("all expected *.bench.ts files exist", () => {
    for (const file of EXPECTED_BENCH_FILES) {
      expect(fs.existsSync(path.join(benchDir, file)), `missing: ${file}`).toBe(true);
    }
  });

  it("all expected *.test.ts files exist", () => {
    for (const file of EXPECTED_TEST_FILES) {
      expect(fs.existsSync(path.join(benchDir, file)), `missing: ${file}`).toBe(true);
    }
  });

  it("bench:ci runs bench/timing-gate.test.ts with BENCH_SLOW set", () => {
    const pkg: unknown = JSON.parse(
      fs.readFileSync(path.join(benchDir, "..", "package.json"), "utf8"),
    );
    const scripts =
      typeof pkg === "object" && pkg !== null && "scripts" in pkg ? pkg.scripts : undefined;
    const benchCi =
      typeof scripts === "object" && scripts !== null && "bench:ci" in scripts
        ? scripts["bench:ci"]
        : undefined;
    expect(typeof benchCi).toBe("string");
    const gate = String(benchCi)
      .split("&&")
      .map((step) => step.trim())
      .find((step) => step.includes("bench/timing-gate.test.ts"));
    expect(gate, "bench:ci has no step for bench/timing-gate.test.ts").toBeDefined();
    expect(gate).toMatch(/^BENCH_SLOW=1 vitest run /);
  });

  it("bench:ci runs the physics2d gate alone in its own step", async () => {
    const pkg: unknown = JSON.parse(
      fs.readFileSync(path.join(benchDir, "..", "package.json"), "utf8"),
    );
    const scripts =
      typeof pkg === "object" && pkg !== null && "scripts" in pkg ? pkg.scripts : undefined;
    const benchCi =
      typeof scripts === "object" && scripts !== null && "bench:ci" in scripts
        ? scripts["bench:ci"]
        : undefined;
    const steps = String(benchCi)
      .split("&&")
      .map((step) => step.trim());
    expect(steps).toContain("vitest run --config bench/gate.config.ts");

    const configPath = pathToFileURL(path.join(benchDir, "gate.config.ts")).href;
    const { default: config } = await import(/* @vite-ignore */ configPath);
    expect(config.test.projects).toBeUndefined();
    expect(config.test.root).toBe(path.dirname(benchDir));
    // The package config takes its aliases from `gwenSourceAliases()`.
    expect(unitConfig.resolve?.alias).not.toHaveLength(0);
    expect(config.resolve.alias).toEqual(unitConfig.resolve?.alias);
    expect(config.test.include).toEqual(["bench/physics2d.gate.ts"]);
  });

  it("physics-perf-thresholds.json has all required metric keys", () => {
    const required = [
      "solverHighStepP95Ms",
      "solverHighTunnelRate",
      "solverEsportStepP95Ms",
      "tilemapBuildMs",
      "tilemapPatchMs",
    ];
    for (const key of required) {
      expect(thresholds.metrics, `missing threshold: ${key}`).toHaveProperty(key);
    }
  });

  it("turns each 2D time red at ten times the fastest CI measure and keeps the slowest green", () => {
    const tenTimesSlower = measuredPayload({
      solverHighStepP95Ms: CI_FASTEST.solverHighStepP95Ms * 10,
      solverEsportStepP95Ms: CI_FASTEST.solverEsportStepP95Ms * 10,
      tilemapBuildMs: CI_FASTEST.tilemapBuildMs * 10,
      tilemapPatchMs: CI_FASTEST.tilemapPatchMs * 10,
    });
    const red = evaluatePerfGate(tenTimesSlower, thresholds);
    for (const name of Object.keys(CI_FASTEST)) {
      expect.soft(red.metrics[name]?.pass, `${name} at ten times the fastest`).toBe(false);
    }

    expect(evaluatePerfGate(measuredPayload(CI_SLOWEST), thresholds).failures).toEqual([]);
  });

  it("states the source of the 4x margin in the limits file and allows no tunnelling", () => {
    expect(thresholds).toHaveProperty(
      "margin",
      expect.stringMatching(/4x.*18 CI jobs.*2026-12-25/),
    );
    expect(thresholds.metrics.solverHighTunnelRate.max).toBe(0);
    expect(thresholds.metrics.solverEsportTunnelRate.max).toBe(0);
    for (const [name, slowest] of Object.entries(CI_SLOWEST)) {
      const limit = evaluatePerfGate(measuredPayload(CI_SLOWEST), thresholds).metrics[name];
      expect(limit?.threshold, `${name} below 4x its slowest measure`).toBeGreaterThanOrEqual(
        slowest * 4,
      );
    }
  });

  it("evaluatePerfGate returns pass for a payload within thresholds", () => {
    const payload = {
      solver: {
        scenario: "solver-presets",
        results: [
          {
            preset: "high",
            stepP50Ms: 1,
            stepP95Ms: 5,
            tunnelRate: 0,
            solverIterations: 4,
            stabilityJitterM: 0.001,
          },
          {
            preset: "esport",
            stepP50Ms: 1,
            stepP95Ms: 8,
            tunnelRate: 0,
            solverIterations: 8,
            stabilityJitterM: 0.0005,
          },
        ],
      },
      tilemap: { buildMs: 200, patchMs: 10 },
    };

    const report = evaluatePerfGate(payload, EXAMPLE_LIMITS);
    expect(report.verdict).toBe("pass");
    expect(report.score).toBe(100);
  });

  it("evaluatePerfGate returns fail when a metric exceeds threshold", () => {
    const payload = {
      solver: {
        scenario: "solver-presets",
        results: [
          {
            preset: "high",
            stepP50Ms: 1,
            stepP95Ms: 99,
            tunnelRate: 0,
            solverIterations: 4,
            stabilityJitterM: 0.001,
          },
          {
            preset: "esport",
            stepP50Ms: 1,
            stepP95Ms: 8,
            tunnelRate: 0,
            solverIterations: 8,
            stabilityJitterM: 0.0005,
          },
        ],
      },
      tilemap: { buildMs: 200, patchMs: 10 },
    };

    const report = evaluatePerfGate(payload, EXAMPLE_LIMITS);
    expect(report.verdict).toBe("fail");
  });
});
