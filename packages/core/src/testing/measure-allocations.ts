import { PerformanceObserver } from "node:perf_hooks";

import { GwenError } from "@gwenjs/schema";

/** Thrown by `measureAllocations` and `requireGc`. */
const AllocErrorCodes = {
  OPS_INVALID: "CORE:ALLOC_OPS_INVALID",
  WARMUP_INVALID: "CORE:ALLOC_WARMUP_INVALID",
  GC_MISSING: "CORE:ALLOC_GC_MISSING",
} as const;

/**
 * Returns `globalThis.gc`.
 * @throws {GwenError} CORE:ALLOC_GC_MISSING when Node runs without `--expose-gc`.
 */
export function requireGc(): () => void {
  const gc = globalThis.gc;
  if (typeof gc !== "function") {
    throw new GwenError(
      AllocErrorCodes.GC_MISSING,
      "measureAllocations: run via pnpm test:alloc, --expose-gc is missing.",
    );
  }
  return gc;
}

export function flushMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

export function readGcStarts(entries: ArrayLike<{ startTime: number }>, into: number[]): void {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry !== undefined) into.push(entry.startTime);
  }
}

export interface AllocationReport {
  /** heapUsed after `run` minus heapUsed after the forced GC before `run`. */
  allocatedBytes: number;
  /** GC events whose start time falls inside the measured `run`. */
  gcCount: number;
  /** heapUsed after a forced GC following `run`, minus the pre-run baseline. */
  retainedBytes: number;
  /** `allocatedBytes / ops`. */
  bytesPerOp: number;
}

export interface MeasureAllocOptions {
  warmup: number;
  ops: number;
}

/**
 * Generic heap window for #56 and #113.
 * The frame gate does not call this. A wrapper around `advance` moved
 * `pool.cycle` and `entity.index` over the recorded margin.
 * `--expose-gc` must already be set. This function does not turn it on.
 * @throws {GwenError} CORE:ALLOC_WARMUP_INVALID when `opts.warmup` is not an integer of 0 or more.
 * @throws {GwenError} CORE:ALLOC_OPS_INVALID when `opts.ops` is not a positive integer.
 * @throws {GwenError} CORE:ALLOC_GC_MISSING when `--expose-gc` is not set.
 */
export async function measureAllocations(
  run: () => void | Promise<void>,
  opts: MeasureAllocOptions,
): Promise<AllocationReport> {
  if (!Number.isInteger(opts.warmup) || opts.warmup < 0) {
    throw new GwenError(
      AllocErrorCodes.WARMUP_INVALID,
      "measureAllocations: warmup must be a non-negative integer.",
    );
  }
  if (!Number.isInteger(opts.ops) || opts.ops <= 0) {
    throw new GwenError(
      AllocErrorCodes.OPS_INVALID,
      "measureAllocations: ops must be a positive integer.",
    );
  }

  const gc = requireGc();

  const gcStarts: number[] = [];
  const observer = new PerformanceObserver((list) => {
    readGcStarts(list.getEntries(), gcStarts);
  });
  try {
    observer.observe({ entryTypes: ["gc"] });
    for (let i = 0; i < opts.warmup; i++) await run();

    gc();
    await flushMacrotask();
    gcStarts.length = 0;
    readGcStarts(observer.takeRecords(), gcStarts);
    gcStarts.length = 0;

    const t0 = performance.now();
    const h0 = process.memoryUsage().heapUsed;
    await run();
    const h1 = process.memoryUsage().heapUsed;
    const t1 = performance.now();

    await flushMacrotask();
    readGcStarts(observer.takeRecords(), gcStarts);
    let gcCount = 0;
    for (const start of gcStarts) {
      if (start >= t0 && start <= t1) gcCount += 1;
    }

    gc();
    await flushMacrotask();
    return {
      allocatedBytes: h1 - h0,
      gcCount,
      retainedBytes: process.memoryUsage().heapUsed - h0,
      bytesPerOp: (h1 - h0) / opts.ops,
    };
  } finally {
    observer.disconnect();
  }
}
