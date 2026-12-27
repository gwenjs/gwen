/**
 * @file The nodes of a slot a pool takes again: a 2D local scale of `1,1`, or the scale of the
 * place, and a fresh world pose, in 2D and 3D, all before `onReset`.
 */

import type { SpawnPlace } from "@gwenjs/schema";

import { snapTransformHistory } from "../../../bridge/history-snap";
import { transformBridge } from "../../../bridge/transform-bridge";
import type { WasmBridge } from "../../../bridge/wasm-bridge";

/**
 * Sets the local scale of the 2D node at `index` to `scale` and refreshes its world pose, see
 * {@link snapTransformHistory}. The snap covers the 3D node too, whose raw read updates by
 * itself. No bridge: nothing. Returns whether the slot has a 3D node.
 */
export function freshenReuseNode(
  owner: WasmBridge | undefined,
  index: number,
  scale: SpawnPlace["scale"] = 1,
): boolean {
  if (owner === undefined) return false;
  const bridge = transformBridge(owner);
  if (bridge.hasEntityTransform(index) === true) {
    const sx = typeof scale === "number" ? scale : scale[0];
    const sy = typeof scale === "number" ? scale : scale[1];
    bridge.setEntityLocalScale(index, sx, sy);
  }
  return snapTransformHistory(owner, index);
}
