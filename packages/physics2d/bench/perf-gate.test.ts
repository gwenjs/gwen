/**
 * @module perf-gate.test
 * Unit tests for the `evaluatePerfGate` function in `perf-score.ts`.
 *
 * Tests cover:
 * - Passing payload → verdict=pass, score=100
 * - Degraded payload → verdict=fail with correct metric failures
 * - Absent, null or not finite measure → the metric fails and is named
 * - Metric with no limit in the file → fails
 * - One line per metric, red lines kept as failures
 * - Raw bench JSON readers → `null` for absent data
 * - Reserved metrics → null values and pass=true
 * - Partial failures → score is proportional to passing weight
 */

import { describe, it, expect } from "vitest";
import * as score from "./perf-score";
import { evaluatePerfGate } from "./perf-score";
import type { PerfPayload, PerfReport, PerfThresholds } from "./perf-score";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Example limits. The real ones are checked against real measures by `physics2d.gate.ts`. */
const thresholds: PerfThresholds = {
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

/** A payload where all metrics are well under their thresholds. */
const passingPayload: PerfPayload = {
  solver: {
    scenario: "solver-presets",
    results: [
      { preset: "low", stepP95Ms: 0.5, tunnelRate: 0, solverIterations: 2, stabilityJitterM: 0 },
      { preset: "medium", stepP95Ms: 1, tunnelRate: 0, solverIterations: 4, stabilityJitterM: 0 },
      { preset: "high", stepP95Ms: 5, tunnelRate: 0, solverIterations: 8, stabilityJitterM: 0 },
      { preset: "esport", stepP95Ms: 6, tunnelRate: 0, solverIterations: 16, stabilityJitterM: 0 },
    ],
  },
  tilemap: { buildMs: 100, patchMs: 10 },
};

/** A payload where all measured metrics exceed their thresholds. */
const degradedPayload: PerfPayload = {
  solver: {
    scenario: "solver-presets",
    results: [
      { preset: "low", stepP95Ms: 1, tunnelRate: 1 },
      { preset: "medium", stepP95Ms: 1, tunnelRate: 1 },
      { preset: "high", stepP95Ms: 99, tunnelRate: 0.5 },
      { preset: "esport", stepP95Ms: 99, tunnelRate: 0.5 },
    ],
  },
  tilemap: { buildMs: 9999, patchMs: 999 },
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("evaluatePerfGate", () => {
  it("passing payload returns verdict=pass and score=100", () => {
    const report = evaluatePerfGate(passingPayload, thresholds);

    expect(report.verdict).toBe("pass");
    expect(report.score).toBe(100);
  });

  it("degraded payload returns verdict=fail with correct metric failures", () => {
    const report = evaluatePerfGate(degradedPayload, thresholds);

    expect(report.verdict).toBe("fail");
    expect(report.metrics["solverHighTunnelRate"]?.pass).toBe(false);
    expect(report.metrics["tilemapBuildMs"]?.pass).toBe(false);
  });

  it("fails and names a metric whose measure is absent, null or not finite", () => {
    const report = evaluatePerfGate(
      {
        solver: {
          scenario: "solver-presets",
          results: [
            { preset: "high", stepP95Ms: null, tunnelRate: Number.NaN },
            { preset: "esport", stepP95Ms: Number.POSITIVE_INFINITY, tunnelRate: 0 },
          ],
        },
        tilemap: { patchMs: 10 },
      },
      thresholds,
    );

    for (const name of [
      "solverHighStepP95Ms",
      "solverHighTunnelRate",
      "solverEsportStepP95Ms",
      "tilemapBuildMs",
    ]) {
      expect(report.metrics[name], name).toMatchObject({ value: null, pass: false });
    }
    expect(report.verdict).toBe("fail");
    expect(report.failures).toEqual([
      "gate solverHighStepP95Ms: absent <= 10 ms red",
      "gate solverHighTunnelRate: absent <= 0 ratio red",
      "gate solverEsportStepP95Ms: absent <= 12 ms red",
      "gate tilemapBuildMs: absent <= 1000 ms red",
    ]);
  });

  it("fails and names the step times of missing solver rows", () => {
    const incompletePayload: PerfPayload = {
      solver: {
        scenario: "solver-presets",
        results: [
          { preset: "low", stepP95Ms: 0.5, tunnelRate: 0 },
          { preset: "medium", stepP95Ms: 1, tunnelRate: 0 },
        ],
      },
      tilemap: { buildMs: 100, patchMs: 10 },
    };

    let report: PerfReport | undefined;
    expect(() => {
      report = evaluatePerfGate(incompletePayload, thresholds);
    }).not.toThrow();

    expect(report?.verdict).toBe("fail");
    expect(report?.failures).toContain("gate solverHighStepP95Ms: absent <= 10 ms red");
    expect(report?.failures).toContain("gate solverEsportStepP95Ms: absent <= 12 ms red");
  });

  it("fails a metric that has no limit in the file", () => {
    const { solverHighStepP95Ms: _removed, ...metrics } = thresholds.metrics;
    const report = evaluatePerfGate(passingPayload, { ...thresholds, metrics });

    expect(report.metrics["solverHighStepP95Ms"]).toMatchObject({ threshold: null, pass: false });
    expect(report.verdict).toBe("fail");
    expect(report.failures).toEqual(["gate solverHighStepP95Ms: 5.000000 <= absent ms red"]);
  });

  it("compares the esport tunnel rate with a limit of 0", () => {
    const report = evaluatePerfGate(degradedPayload, thresholds);

    expect(report.metrics["solverEsportTunnelRate"]).toMatchObject({
      value: 0.5,
      threshold: 0,
      weight: 4,
      unit: "ratio",
      pass: false,
    });
  });

  it("gives one line per metric and keeps the red ones as failures", () => {
    const report = evaluatePerfGate(
      { ...passingPayload, tilemap: { buildMs: 1000.5, patchMs: 120 } },
      thresholds,
    );

    expect(report.lines).toEqual([
      "gate solverHighStepP95Ms: 5.000000 <= 10 ms green",
      "gate solverHighTunnelRate: 0.000000 <= 0 ratio green",
      "gate solverEsportStepP95Ms: 6.000000 <= 12 ms green",
      "gate solverEsportTunnelRate: 0.000000 <= 0 ratio green",
      "gate tilemapBuildMs: 1000.500000 <= 1000 ms red",
      "gate tilemapPatchMs: 120.000000 <= 120 ms green",
    ]);
    expect(report.failures).toEqual(["gate tilemapBuildMs: 1000.500000 <= 1000 ms red"]);
  });

  it("reserved metrics have null values and pass=true", () => {
    const report = evaluatePerfGate(passingPayload, thresholds);

    expect(report.metrics["droppedEvents"]?.value).toBeNull();
    expect(report.metrics["droppedEvents"]?.pass).toBe(true);
    expect(report.metrics["allocations"]?.value).toBeNull();
    expect(report.metrics["allocations"]?.pass).toBe(true);
  });

  it("score is proportional to passing weight", () => {
    // Use degraded payload — only some metrics will pass (if any), so score < 100.
    // The degraded payload has high.tunnelRate=0.5 (> max 0) and high.stepP95Ms=99 (> max 10),
    // esport.stepP95Ms=99 (> max 12), tilemapBuildMs=9999 (> max 1000), tilemapPatchMs=999 (> max 120).
    // All measured metrics fail → score = 0.
    const allFailReport = evaluatePerfGate(degradedPayload, thresholds);
    expect(allFailReport.score).toBeGreaterThanOrEqual(0);
    expect(allFailReport.score).toBeLessThan(100);

    // Construct a partially-passing payload: only tilemap metrics exceed thresholds.
    const partialPayload: PerfPayload = {
      solver: {
        scenario: "solver-presets",
        results: [
          { preset: "low", stepP95Ms: 0.5, tunnelRate: 0 },
          { preset: "medium", stepP95Ms: 1, tunnelRate: 0 },
          { preset: "high", stepP95Ms: 5, tunnelRate: 0 }, // passes
          { preset: "esport", stepP95Ms: 6, tunnelRate: 0 }, // passes
        ],
      },
      tilemap: { buildMs: 9999, patchMs: 999 }, // fails
    };
    const partialReport = evaluatePerfGate(partialPayload, thresholds);
    expect(partialReport.score).toBeGreaterThan(0);
    expect(partialReport.score).toBeLessThan(100);
  });
});

describe("bench JSON readers", () => {
  it("reads the solver rows of unknown JSON with null for absent data", () => {
    const json: unknown = {
      scenario: "solver-presets",
      results: [
        { preset: "high", stepP95Ms: 2.5, tunnelRate: 0, solverIterations: 6 },
        { preset: "esport", stepP95Ms: null },
        "not a row",
      ],
    };

    expect(score.readSolverBench?.(json)).toEqual({
      scenario: "solver-presets",
      results: [
        { preset: "high", stepP95Ms: 2.5, tunnelRate: 0 },
        { preset: "esport", stepP95Ms: null, tunnelRate: null },
      ],
    });
    expect(score.readSolverBench?.(null)).toEqual({ scenario: null, results: [] });
  });

  it("reads the slower tilemap median and null for a missing bench", () => {
    const file = (median: number) => ({
      groups: [{ benchmarks: [{ name: "buildTilemapPhysicsChunks 256×128", median }] }],
    });
    const json: unknown = { files: [file(3), file(2)] };

    expect(score.readTilemapBench?.(json)).toEqual({ buildMs: 3, patchMs: null });
    expect(score.readTilemapBench?.({})).toEqual({ buildMs: null, patchMs: null });
  });
});
