import type { WasmBridge } from "./wasm-bridge";

/**
 * Makes the current pose of a reused slot the only pose a render may read: no interpolation
 * from the previous life. No bridge, no node, or no commit yet: the call writes nothing. Called
 * on the raw exports: only the pool reads them, so the always-loaded transform bridges stay as
 * they are.
 * @internal
 */
export function snapTransformHistory(bridge: WasmBridge | undefined, index: number): void {
  const raw = bridge?.engine();
  raw?.transform_history_snap?.(index);
  raw?.transform3d_history_snap?.(index);
}
