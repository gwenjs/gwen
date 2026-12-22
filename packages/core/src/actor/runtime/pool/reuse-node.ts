/**
 * @file The 2D node of a slot a pool takes again: a local scale of `1,1` and a fresh world pose,
 * both before `onReset`.
 */

import { snapTransformHistory } from "../../../bridge/history-snap";
import { transformBridge } from "../../../bridge/transform-bridge";
import type { WasmBridge } from "../../../bridge/wasm-bridge";

/**
 * Resets the local scale of the node at `index` and refreshes its world pose. No bridge or no 2D
 * node: nothing. Before the first history commit the snap writes nothing, so the world is updated
 * instead. After it, only the snap runs: a full update walks every node.
 */
export function freshenReuseNode(owner: WasmBridge | undefined, index: number): void {
  if (owner === undefined) return;
  const bridge = transformBridge(owner);
  if (bridge.hasEntityTransform(index) !== true) return;
  bridge.setEntityLocalScale(index, 1, 1);
  if (bridge.transformHistoryPtr(0) === 0) bridge.updateTransforms();
  else snapTransformHistory(owner, index);
}
