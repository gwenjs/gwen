import type { WasmBridge } from "./wasm-bridge";

/**
 * Makes the world pose of the node at `index` current, and the only pose a render may read: no
 * interpolation from the previous life of a reused slot. Only its parent chain and its subtree
 * are recomputed: a full update walks every node. Before the first 2D history commit the world
 * pose is current and no buffer is written. No bridge or no node: the call does nothing. Called
 * on the raw exports: only the pool and a spawn under a parent read them, so the always-loaded
 * transform bridges stay as they are. Returns whether the entity has a 3D node, with or without a
 * 3D commit.
 * @internal
 */
export function snapTransformHistory(bridge: WasmBridge | undefined, index: number): boolean {
  const raw = bridge?.engine();
  raw?.transform_history_snap?.(index);
  return raw?.transform3d_history_snap?.(index) === true;
}
