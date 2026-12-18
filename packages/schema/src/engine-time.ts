/**
 * The time facet of the engine. Satellites read it from here, never from core.
 * Simulation time stops while a hold is live; `timeScale` is a separate knob.
 */

/**
 * Why the simulation is held. The engine uses `navigation` (a scene change), `overlay` (a
 * modal overlay is open), `hidden` (the tab is hidden) and `hmr`. `game` is the default of
 * `holdSimulation()`. Any other string is a reason of the game or of a plugin.
 */
export type GwenHoldReason = "game" | "navigation" | "overlay" | "hidden" | "hmr" | (string & {});

export interface GwenEngineTime {
  /** Simulation time of the current step, in seconds. 0 while a hold is live. */
  readonly deltaTime: number;
  /** Real time of the current hook pass: capped raw frame time, no `timeScale`, no hold. */
  readonly realDeltaTime: number;
  /** Simulation speed. Not written by a hold. A change emits `engine:timescale`. */
  timeScale: number;
  /** True while at least one hold is live. */
  readonly simulationPaused: boolean;
  /** The reason of each live hold, oldest first. */
  readonly simulationHoldReasons: readonly GwenHoldReason[];
  /**
   * Stop simulation time until the returned function is called. Holds add up.
   *
   * @throws {GwenError} `CORE:FEATURE_DISABLED` when the build has the feature `simulationHold` off.
   */
  holdSimulation(reason?: GwenHoldReason): () => void;
  /** `false` makes every hold a no-op (server, headless). */
  pausable: boolean;
  /** `false` keeps the simulation running while the tab is hidden. */
  pauseWhenHidden: boolean;
}
