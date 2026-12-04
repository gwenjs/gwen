import { createRealEngine, isFrameBudgetAdvisory } from "@gwenjs/core/testing";
import type { GwenEngine } from "@gwenjs/core";
import type { GwenErrorPayload, GwenLogEntry, IGwenLogProvider } from "@gwenjs/schema";
import type { PluginConformanceSpec } from "./types.js";

/** One real engine. `events` and `logs` record the error bus and the logger minus the engine's frame-budget advisories. */
export interface OpenedEngine {
  readonly engine: GwenEngine;
  readonly events: readonly GwenErrorPayload[];
  readonly logs: readonly GwenLogEntry[];
  /**
   * Advance the handle. The first call runs `startExternal`
   * (`packages/core/src/testing/create-real-engine.ts:103`).
   */
  advance(frames: number, dt: number): Promise<void>;
}

/**
 * Boot a real engine for one check and dispose it afterwards.
 * `variant` comes from the spec. When it is absent, the variant is `light`.
 */
export async function withEngine<T>(
  spec: PluginConformanceSpec,
  run: (open: OpenedEngine) => Promise<T>,
): Promise<T> {
  const events: GwenErrorPayload[] = [];
  const logs: GwenLogEntry[] = [];
  const capture: IGwenLogProvider = {
    handle(entry: GwenLogEntry): void {
      // The frame-budget warning reads the wall clock: it measures the machine, not the plugin.
      if (isFrameBudgetAdvisory(entry)) return;
      logs.push(entry);
    },
  };
  const handle = await createRealEngine({
    variant: spec.variant ?? "light",
    maxEntities: 1024,
    debug: true,
    logger: { providers: [capture], minLevel: "debug" },
  });
  try {
    handle.engine.errors.on((event) => {
      events.push(event);
    });
    return await run({
      engine: handle.engine,
      events,
      logs,
      advance: (frames, dt) => handle.advance(frames, dt),
    });
  } finally {
    await handle.dispose();
  }
}
