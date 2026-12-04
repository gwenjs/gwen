import type { IGwenLogger } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

import type { EngineFramePhaseMs } from "../../src/engine/engine-types.js";
import { recordPhaseBudget, type PhaseSample } from "../../src/engine/phase-budget.js";

interface Recorded {
  readonly message: string;
  readonly payload: Record<string, unknown> | undefined;
}

/** A real logger that keeps every warn. No clock, no provider. */
function recordingLogger(): { logger: IGwenLogger; warns: Recorded[] } {
  const warns: Recorded[] = [];
  const logger: IGwenLogger = {
    debug() {},
    info() {},
    warn(message, payload) {
      warns.push({ message, payload });
    },
    error() {},
    child() {
      return logger;
    },
  };
  return { logger, warns };
}

function emptySlot(): EngineFramePhaseMs {
  return { tick: 0, plugins: 0, wasm: 0, update: 0, render: 0, afterTick: 0, total: 0 };
}

/** Six consecutive phases of `ms` each, stamped from zero. */
function sampleOf(ms: number, targetFPS = 60): PhaseSample {
  return {
    sumPhases: false,
    displayTimed: false,
    displayT0: 0,
    t0: 0,
    t1: 0,
    t2: ms,
    t3: ms * 2,
    t5: ms * 3,
    t6: ms * 4,
    t7: ms * 5,
    t8: ms * 6,
    targetFPS,
    frame: 7,
  };
}

const PHASES = ["tick", "plugins", "wasm", "update", "render", "afterTick"] as const;

describe("recordPhaseBudget", () => {
  it("marks every frame-budget warning as an advisory with its phase, ms, budget and frame", () => {
    const { logger, warns } = recordingLogger();
    recordPhaseBudget(emptySlot(), sampleOf(20), logger);
    expect(warns.map((warn) => warn.payload)).toEqual(
      PHASES.map((phase) => ({
        advisory: "frame-budget",
        phase,
        ms: "20.00",
        budgetMs: "16.67",
        frame: 7,
      })),
    );
    expect(warns.map((warn) => warn.message)).toEqual(
      PHASES.map((phase) => `phase "${phase}" exceeded 50% of frame budget`),
    );
    warns.length = 0;
    recordPhaseBudget(emptySlot(), sampleOf(8), logger);
    expect(warns).toEqual([]);
    // Exactly half of a 20 ms budget is not over it.
    recordPhaseBudget(emptySlot(), sampleOf(10, 50), logger);
    expect(warns).toEqual([]);
    // A NaN budget never warns.
    recordPhaseBudget(emptySlot(), sampleOf(20, Number.NaN), logger);
    expect(warns).toEqual([]);
    // A NaN stamp makes the two phases it bounds NaN. They never warn.
    recordPhaseBudget(emptySlot(), { ...sampleOf(20), t3: Number.NaN }, logger);
    expect(warns.map((warn) => warn.payload?.phase)).toEqual([
      "tick",
      "update",
      "render",
      "afterTick",
    ]);
  });
});
