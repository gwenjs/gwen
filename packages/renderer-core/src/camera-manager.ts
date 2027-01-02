// packages/renderer-core/src/camera-manager.ts
/**
 * @file CameraManager — per-frame camera state store.
 *
 * Written once per frame by CameraSystem (camera-core), read by renderers.
 * Priority resolution: if an existing state for a viewport has strictly higher
 * priority than the incoming state, the incoming state is ignored. Equal
 * priority = last write wins.
 */

import type { CameraState, CameraStateStore as CameraManager } from "@gwenjs/schema";

/** Same type as schema {@link CameraStateStore}. */
export type { CameraManager };

export class CameraManagerImpl implements CameraManager {
  private readonly _states = new Map<string, CameraState>();
  /** One per `CameraSystem`, the last answers: the cameras now, or undefined when the store holds
   * them. `inStep`: the step started, its camera pass did not run. */
  readonly asks: ((inStep: boolean) => ReadonlyMap<string, CameraState> | undefined)[] = [];
  /** True from the start of a step to the camera pass: `get` and `getAll` ask first. */
  inStep = false;
  /** What `getAll` gives in a step, set by `CameraSystem`: one map, that a game may keep. */
  live: ReadonlyMap<string, CameraState> | undefined;

  /** The cameras, with those that no pass gave yet. */
  give(): ReadonlyMap<string, CameraState> {
    return this.asks.at(-1)?.(this.inStep) ?? this._states;
  }

  set(viewportId: string, state: CameraState): void {
    const existing = this._states.get(viewportId);
    if (existing !== undefined && existing.priority > state.priority) return;
    this._states.set(viewportId, state);
  }

  get(viewportId: string): CameraState | undefined {
    return this.getAll().get(viewportId);
  }

  getAll(): ReadonlyMap<string, CameraState> {
    return (this.inStep && this.live) || this._states;
  }

  clearFrame(): void {
    this.inStep = false;
    this._states.clear();
  }
}
