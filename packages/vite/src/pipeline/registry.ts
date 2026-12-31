import type { GwenSourceTransform } from "./types.js";
import type { GwenOptimizerUserOptions } from "../types.js";
import { actorName } from "../transforms/actor-name.js";
import { asyncContext } from "../transforms/async-context.js";
import { hoistChunkColumns } from "../transforms/hoist-chunk-columns.js";
import { hotPathWarn } from "../transforms/hot-path-warn.js";
import { layoutName } from "../transforms/layout-name.js";
import { prefabName } from "../transforms/prefab-name.js";
import { queryHoist } from "../transforms/query-hoist.js";
import { systemName } from "../transforms/system-name.js";

/** Built-in units in application order. */
export const BUILT_IN_UNITS: GwenSourceTransform[] = [
  asyncContext,
  systemName,
  actorName,
  prefabName,
  layoutName,
  queryHoist,
  hotPathWarn,
];

/** Units that run unless `optimizer: false`, after every built-in unit. */
export const OPTIMIZER_UNITS: GwenSourceTransform[] = [hoistChunkColumns];

/** The optimizer is on unless `optimizer: false`. `undefined`, `true` and an options object turn it on. */
export function optimizerEnabled(option: boolean | GwenOptimizerUserOptions | undefined): boolean {
  return option !== false;
}

/** Only an options object with `debug: true` logs the skipped loops. */
export function optimizerDebug(option: boolean | GwenOptimizerUserOptions | undefined): boolean {
  return typeof option === "object" && option.debug === true;
}

/**
 * The units and the skip log of one `optimizer` value. `false` removes the two units that hoist,
 * `gwen:query-hoist` and `gwen:hoist-chunk-columns`, and keeps every other one in its place.
 */
export function optimizerSetup(
  option: boolean | GwenOptimizerUserOptions | undefined,
  builtIns: readonly GwenSourceTransform[] = BUILT_IN_UNITS,
): { units: GwenSourceTransform[]; debug: boolean } {
  const units = optimizerEnabled(option)
    ? [...builtIns, ...OPTIMIZER_UNITS]
    : builtIns.filter((unit) => unit !== queryHoist);
  return { units, debug: optimizerDebug(option) };
}
