/** Which engine, dev or production, each measure of `pnpm test:alloc` runs on. */

import { ALLOC_PATH_NAMES, type AllocPathName } from "./evaluate-alloc-gate";

/**
 * The only measures of the production engine: two paths of `frame-alloc.gate.ts` and one gate
 * file. A dev engine builds a new run object for each prefab `init`, so they allocate there.
 * Every other path, gate file and test of the alloc run stays on the dev engine.
 */
export const PRODUCTION_MEASURES: readonly string[] = [
  "pool.cycle.init.patch",
  "pool.cycle.init.row",
  "bench/alloc/pool-pose-3d.gate.ts",
];

/** The paths `frame-alloc.gate.ts` measures on a dev engine (`dev`) or a production one. */
export function pathsFor(dev: boolean): readonly AllocPathName[] {
  return ALLOC_PATH_NAMES.filter((path) => PRODUCTION_MEASURES.includes(path) !== dev);
}
