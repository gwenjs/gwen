import { PerformanceObserver } from "node:perf_hooks";

export function requireGc(): () => void {
  const gc = globalThis.gc;
  if (typeof gc !== "function") {
    throw new Error("[ALLOC GATE] run via pnpm test:alloc (--expose-gc missing)");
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
 */
export async function measureAllocations(
  run: () => void | Promise<void>,
  opts: MeasureAllocOptions,
): Promise<AllocationReport> {
  if (!Number.isInteger(opts.warmup) || opts.warmup < 0) {
    throw new Error("[ALLOC GATE] measureAllocations: warmup must be >= 0");
  }
  if (!Number.isInteger(opts.ops) || opts.ops <= 0) {
    throw new Error("[ALLOC GATE] measureAllocations: ops must be > 0");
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
