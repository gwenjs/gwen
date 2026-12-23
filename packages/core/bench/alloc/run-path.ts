import { pathsFor } from "./engine-mode";
import {
  type AllocMeasurement,
  type AllocPathName,
  type AllocRunConfig,
  type AllocThresholds,
} from "./evaluate-alloc-gate";
import { measureFrameAllocations } from "./measure";
import { createScenario, type ScenarioOptions } from "./scenarios";

/** A pool path acquires on one frame and releases on the next: it measures whole pairs. */
const POOL_PATHS: readonly AllocPathName[] = [
  "pool.cycle",
  "pool.cycle.init.patch",
  "pool.cycle.init.row",
  "pool.cycle.place",
];

export function runningNodeMajor(): number {
  const major = Number(process.versions.node.split(".")[0]);
  if (!Number.isInteger(major)) {
    throw new Error(`[ALLOC GATE] unreadable Node version ${process.versions.node}`);
  }
  return major;
}

export function configFor(path: AllocPathName, thresholds: AllocThresholds): AllocRunConfig {
  const frames = thresholds.paths[path]?.frames ?? thresholds.run.frames;
  return {
    warmupFrames: thresholds.run.warmupFrames,
    frames,
    repeats: thresholds.run.repeats,
  };
}

export async function measurePath(
  path: AllocPathName,
  thresholds: AllocThresholds,
  options?: ScenarioOptions,
): Promise<AllocMeasurement> {
  const cfg = configFor(path, thresholds);
  if (POOL_PATHS.includes(path) && (cfg.warmupFrames % 2 !== 0 || cfg.frames % 2 !== 0)) {
    throw new Error(`[ALLOC GATE] ${path}: warmupFrames and frames must be even`);
  }
  const e1 = thresholds.entities[0];
  const e2 = thresholds.entities[1];
  if (e1 === undefined || e2 === undefined || e2 === e1) {
    throw new Error("[ALLOC GATE] thresholds.entities must be [E1, E2]");
  }
  const scenario = createScenario(path, options);
  const bytesAtE1 = await measureFrameAllocations(scenario, e1, cfg);
  const bytesAtE2 = await measureFrameAllocations(scenario, e2, cfg);
  return {
    path,
    bytesPerFrame: bytesAtE1,
    bytesPerEntityFrame: (bytesAtE2 - bytesAtE1) / (e2 - e1),
  };
}

/** The paths of this run: those of a dev engine (`dev`) or of a production one. */
export function eachAllocPath(dev: boolean): readonly AllocPathName[] {
  return pathsFor(dev);
}
