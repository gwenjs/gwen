import type { TransformBridge } from "./transform-bridge";
import type { WasmBridge } from "./wasm-bridge";

/**
 * Makes the current pose of a reused slot the only pose a render may read: no interpolation
 * from the previous life. No bridge, no node, or no commit yet: the call writes nothing. Called
 * on the raw exports: only the pool and a spawn under a parent read them, so the always-loaded
 * transform bridges stay as they are.
 * @internal
 */
export function snapTransformHistory(bridge: WasmBridge | undefined, index: number): void {
  const raw = bridge?.engine();
  raw?.transform_history_snap?.(index);
  raw?.transform3d_history_snap?.(index);
}

/**
 * Makes the world pose of the node at `index` current before the next update, then snaps it.
 * Before the first 2D history commit the snap writes nothing, so the world is updated instead.
 * After it, only the snap runs: a full update walks every node. `stale` is the bridge of a 2D
 * node written since that update: without it, only the snap runs.
 * @internal Used by a spawn under a parent and by a pool reuse.
 */
export function refreshWorldPose(
  owner: WasmBridge,
  index: number,
  stale: TransformBridge | undefined,
): void {
  if (stale?.transformHistoryPtr(0) === 0) stale.updateTransforms();
  snapTransformHistory(owner, index);
}
