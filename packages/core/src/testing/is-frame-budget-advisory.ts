import type { GwenLogEntry } from "@gwenjs/schema";

import { FRAME_BUDGET_ADVISORY } from "../engine/phase-budget.js";

/**
 * `true` for the engine's frame-budget warning. It reads the wall clock, so it
 * measures the machine and not the code under test. A harness drops it.
 */
export function isFrameBudgetAdvisory(entry: GwenLogEntry): boolean {
  return entry.payload?.advisory === FRAME_BUDGET_ADVISORY;
}
