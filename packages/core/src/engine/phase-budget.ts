import type { IGwenLogger } from "@gwenjs/schema";

import type { EngineFramePhaseMs } from "./engine-types.js";
import { frameBudgetMs } from "./frame-limit.js";

/** One timed pass through `_runFrame`. Times are `performance.now()` stamps. */
export interface PhaseSample {
  sumPhases: boolean;
  displayTimed: boolean;
  displayT0: number;
  t0: number;
  t1: number;
  t2: number;
  t3: number;
  t5: number;
  t6: number;
  t7: number;
  t8: number;
  targetFPS: number;
  frame: number;
}

/**
 * `payload.advisory` of every frame-budget warning. The engine owns the value.
 * It lets a test harness tell a wall-clock warning from one a plugin wrote.
 */
export const FRAME_BUDGET_ADVISORY = "frame-budget";

/** Warn when `ms` is more than half of `budget`. A NaN `ms` or `budget` stays silent. */
function warnOverBudget(
  logger: IGwenLogger,
  phase: string,
  ms: number,
  budget: number,
  frame: number,
): void {
  if (!(ms > budget * 0.5)) return;
  logger.warn(`phase "${phase}" exceeded 50% of frame budget`, {
    advisory: FRAME_BUDGET_ADVISORY,
    phase,
    ms: ms.toFixed(2),
    budgetMs: budget.toFixed(2),
    frame,
  });
}

/**
 * Write one step onto `slot`. The first step of a display frame replaces the
 * slot. Later steps add. Returns the display-frame clock for the next step.
 */
export function recordPhaseBudget(
  slot: EngineFramePhaseMs,
  sample: PhaseSample,
  logger: IGwenLogger,
): { displayTimed: boolean; displayT0: number } {
  const tick = sample.t2 - sample.t1;
  const plugins = sample.t3 - sample.t2;
  const wasm = sample.t5 - sample.t3;
  const update = sample.t6 - sample.t5;
  const render = sample.t7 - sample.t6;
  const afterTick = sample.t8 - sample.t7;
  let displayTimed = sample.displayTimed;
  let displayT0 = sample.displayT0;
  if (sample.sumPhases && displayTimed) {
    slot.tick += tick;
    slot.plugins += plugins;
    slot.wasm += wasm;
    slot.update += update;
    slot.render += render;
    slot.afterTick += afterTick;
    slot.total = sample.t8 - displayT0;
  } else {
    slot.tick = tick;
    slot.plugins = plugins;
    slot.wasm = wasm;
    slot.update = update;
    slot.render = render;
    slot.afterTick = afterTick;
    slot.total = sample.t8 - sample.t0;
    if (sample.sumPhases) {
      displayTimed = true;
      displayT0 = sample.t0;
    }
  }
  const budget = frameBudgetMs(sample.targetFPS);
  warnOverBudget(logger, "tick", tick, budget, sample.frame);
  warnOverBudget(logger, "plugins", plugins, budget, sample.frame);
  warnOverBudget(logger, "wasm", wasm, budget, sample.frame);
  warnOverBudget(logger, "update", update, budget, sample.frame);
  warnOverBudget(logger, "render", render, budget, sample.frame);
  warnOverBudget(logger, "afterTick", afterTick, budget, sample.frame);
  return { displayTimed, displayT0 };
}
