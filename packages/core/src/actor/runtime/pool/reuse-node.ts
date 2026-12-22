/**
 * @file The nodes of a slot a pool takes again: a 2D local scale of `1,1`, or the scale of the
 * place, and a fresh world pose, in 2D and 3D, all before `onReset`.
 */

import type { SpawnPlace } from "@gwenjs/schema";

import { snapTransformHistory } from "../../../bridge/history-snap";
import { transformBridge } from "../../../bridge/transform-bridge";
import type { WasmBridge } from "../../../bridge/wasm-bridge";

/**
 * Sets the local scale of the 2D node at `index` to `scale` and refreshes its world pose. Before the first
 * 2D history commit the snap writes nothing, so the world is updated instead. After it, only the
 * snap runs: a full update walks every node. The snap covers the 3D node too, whose raw read
 * updates by itself. No bridge: nothing.
 */
export function freshenReuseNode(
  owner: WasmBridge | undefined,
  index: number,
  scale: SpawnPlace["scale"] = 1,
): void {
  if (owner === undefined) return;
  const bridge = transformBridge(owner);
  if (bridge.hasEntityTransform(index) === true) {
    const sx = typeof scale === "number" ? scale : scale[0];
    const sy = typeof scale === "number" ? scale : scale[1];
    bridge.setEntityLocalScale(index, sx, sy);
    if (bridge.transformHistoryPtr(0) === 0) bridge.updateTransforms();
  }
  snapTransformHistory(owner, index);
}
