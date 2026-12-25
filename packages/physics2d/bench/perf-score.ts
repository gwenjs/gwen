/**
 * @module perf-score
 * Performance gate evaluation logic for @gwenjs/physics2d benchmarks.
 *
 * Exports the `evaluatePerfGate` function, the raw bench JSON readers and the
 * related types used by perf-gate.test.ts and physics2d.gate.ts.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A single row of solver benchmark output for one preset. */
export interface SolverResultRow {
  /** Name of the physics preset (e.g. 'low', 'medium', 'high', 'esport'). */
  preset: string;
  /** Median step time in milliseconds (optional — may not be emitted by all bench builds). */
  stepP50Ms?: number;
  /** 95th-percentile step time in milliseconds, `null` when not measured. */
  stepP95Ms: number | null;
  /** Fraction of bodies that tunnelled through colliders in [0, 1], `null` when not measured. */
  tunnelRate: number | null;
  /** Number of solver iterations per step (optional). */
  solverIterations?: number;
  /** Positional jitter in metres at steady state (optional). */
  stabilityJitterM?: number;
}

/** Payload emitted by the Rust `bench_solver_presets` binary. */
export interface SolverPayload {
  /** Scenario identifier, expected to be `'solver-presets'`. */
  scenario: string | null;
  /** One row per physics preset. */
  results: SolverResultRow[];
}

/** Timing payload from the tilemap build/patch benchmark. */
export interface TilemapPayload {
  /** Wall-clock time in milliseconds to run `buildTilemapPhysicsChunks`. */
  buildMs: number | null;
  /** Wall-clock time in milliseconds to run `patchTilemapPhysicsChunk`. */
  patchMs: number | null;
}

/** Combined benchmark payload fed to `evaluatePerfGate`. */
export interface PerfPayload {
  /** Solver benchmark results. */
  solver: SolverPayload;
  /** Tilemap benchmark results. */
  tilemap: TilemapPayload;
}

/** A single metric threshold definition from `physics-perf-thresholds.json`. */
export interface MetricThreshold {
  /** Maximum allowed value for the metric. */
  max: number;
  /** Relative weight used to compute the composite score. */
  weight: number;
}

/** Parsed `physics-perf-thresholds.json` structure. */
export interface PerfThresholds {
  /** Threshold file format version. */
  version: number;
  /** Margin of the limits over the measures, and the source of these measures. */
  margin?: string;
  /** Map of metric name → threshold definition. */
  metrics: Record<string, MetricThreshold>;
  /** Reserved metric names and their status strings. */
  reserved?: Record<string, string>;
}

/** Result for a single metric in a `PerfReport`. */
export interface MetricResult {
  /** Measured value, or `null` for reserved metrics and absent measures. */
  value: number | null;
  /** Threshold used for comparison, or `null` for reserved metrics and absent limits. */
  threshold: number | null;
  /** Relative weight of this metric in the composite score. */
  weight: number;
  /** Unit label (e.g. `'ms'`, `'ratio'`, `'count'`). */
  unit: string;
  /** Whether the metric passed its threshold. */
  pass: boolean;
  /** Optional status string for reserved metrics. */
  status?: string;
}

/** Full output of `evaluatePerfGate`. */
export interface PerfReport {
  /** Threshold file format version. */
  version: number;
  /** Overall gate verdict — `'pass'` only if every measured metric passes. */
  verdict: "pass" | "fail";
  /**
   * Weighted composite score in [0, 100].
   * A score of 100 means all measured metrics passed.
   */
  score: number;
  /** Per-metric results, keyed by metric name. */
  metrics: Record<string, MetricResult>;
  /** One `gate <name>: <measured> <= <limit> <unit> <green|red>` line per measured metric. */
  lines: string[];
  /** The red lines of `lines`. */
  failures: string[];
  /** The raw benchmark payload that was evaluated. */
  payload: PerfPayload;
}

// ---------------------------------------------------------------------------
// Raw bench JSON readers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function listOf(value: unknown, key: string): unknown[] {
  const list = isRecord(value) ? value[key] : undefined;
  return Array.isArray(list) ? list : [];
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Reads the `bench_solver_presets --json` output. Absent data is `null`. */
export function readSolverBench(json: unknown): SolverPayload {
  const results: SolverResultRow[] = [];
  for (const row of listOf(json, "results")) {
    if (!isRecord(row) || typeof row["preset"] !== "string") continue;
    results.push({
      preset: row["preset"],
      stepP95Ms: finiteOrNull(row["stepP95Ms"]),
      tunnelRate: finiteOrNull(row["tunnelRate"]),
    });
  }
  const scenario = isRecord(json) ? json["scenario"] : undefined;
  return { scenario: typeof scenario === "string" ? scenario : null, results };
}

/**
 * Reads the `vitest bench --outputJson` output of `tilemap.bench.ts`.
 * Each value is the `median` of the slower project (dev or prod), `null` when a run has none.
 */
export function readTilemapBench(json: unknown): TilemapPayload {
  const benchmarks = listOf(json, "files")
    .flatMap((file) => listOf(file, "groups"))
    .flatMap((group) => listOf(group, "benchmarks"))
    .filter(isRecord);
  const slowerMedian = (fn: string): number | null => {
    const medians = benchmarks
      .filter((item) => String(item["name"]).startsWith(`${fn} `))
      .map((item) => finiteOrNull(item["median"]));
    const measured = medians.filter((median) => median !== null);
    if (measured.length === 0 || measured.length !== medians.length) return null;
    return Math.max(...measured);
  };
  return {
    buildMs: slowerMedian("buildTilemapPhysicsChunks"),
    patchMs: slowerMedian("patchTilemapPhysicsChunk"),
  };
}

// ---------------------------------------------------------------------------
// Core function
// ---------------------------------------------------------------------------

/**
 * Evaluate a performance gate given a benchmark payload and a set of thresholds.
 * A metric fails when its measure is absent or not finite, or when it has no limit.
 *
 * @param payload   - Combined solver + tilemap benchmark measurements.
 * @param thresholds - Threshold definitions loaded from `physics-perf-thresholds.json`.
 * @returns A `PerfReport` with a verdict, composite score, gate lines and per-metric details.
 *
 * @example
 * ```ts
 * import { evaluatePerfGate } from './perf-score';
 * import thresholds from './physics-perf-thresholds.json';
 *
 * const report = evaluatePerfGate(payload, thresholds);
 * console.log(report.lines.join('\n'));
 * ```
 */
export function evaluatePerfGate(payload: PerfPayload, thresholds: PerfThresholds): PerfReport {
  const high = payload.solver.results.find((row) => row.preset === "high");
  const esport = payload.solver.results.find((row) => row.preset === "esport");

  const judge = (name: string, measure: unknown, unit: string): [string, MetricResult] => {
    const def = thresholds.metrics[name];
    const value = finiteOrNull(measure);
    const threshold = def?.max ?? null;
    const pass = value !== null && threshold !== null && value <= threshold;
    return [name, { value, threshold, weight: def?.weight ?? 0, unit, pass }];
  };

  const measuredMetrics: Record<string, MetricResult> = Object.fromEntries([
    judge("solverHighStepP95Ms", high?.stepP95Ms, "ms"),
    judge("solverHighTunnelRate", high?.tunnelRate, "ratio"),
    judge("solverEsportStepP95Ms", esport?.stepP95Ms, "ms"),
    judge("solverEsportTunnelRate", esport?.tunnelRate, "ratio"),
    judge("tilemapBuildMs", payload.tilemap.buildMs, "ms"),
    judge("tilemapPatchMs", payload.tilemap.patchMs, "ms"),
  ]);

  const gates = Object.entries(measuredMetrics).map(([name, item]) => {
    const measured = item.value?.toFixed(6) ?? "absent";
    const limit = item.threshold ?? "absent";
    const color = item.pass ? "green" : "red";
    return {
      pass: item.pass,
      line: `gate ${name}: ${measured} <= ${limit} ${item.unit} ${color}`,
    };
  });

  const reservedMetrics: Record<string, MetricResult> = {
    droppedEvents: {
      value: null,
      threshold: null,
      weight: 0,
      unit: "count",
      pass: true,
      status: thresholds.reserved?.["droppedEvents"] ?? "reserved",
    },
    allocations: {
      value: null,
      threshold: null,
      weight: 0,
      unit: "count",
      pass: true,
      status: thresholds.reserved?.["allocations"] ?? "reserved",
    },
  };

  const totalWeight = Object.values(measuredMetrics).reduce((sum, item) => sum + item.weight, 0);
  const passedWeight = Object.values(measuredMetrics).reduce(
    (sum, item) => sum + (item.pass ? item.weight : 0),
    0,
  );

  return {
    version: thresholds.version,
    verdict: Object.values(measuredMetrics).every((item) => item.pass) ? "pass" : "fail",
    score: totalWeight === 0 ? 100 : Number(((passedWeight / totalWeight) * 100).toFixed(2)),
    metrics: {
      ...measuredMetrics,
      ...reservedMetrics,
    },
    lines: gates.map((gate) => gate.line),
    failures: gates.filter((gate) => !gate.pass).map((gate) => gate.line),
    payload,
  };
}
