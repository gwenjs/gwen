// packages/renderer-core/src/use-layer-parallax.ts
/**
 * @file useLayerParallax — set the parallax factor of a layer for the life of the current scope.
 *
 * The factor the layer had when the call ran comes back when the scope ends. Outside a scope
 * the write stays. Call it from a scene factory, a system or an actor setup.
 *
 * @example
 * ```ts
 * const setFactor = useLayerParallax('background', { x: 0.5, y: 0.5 })
 * onEvent('boss:enter', () => setFactor({ x: 0.2, y: 0.2 }))
 * ```
 */

import { getCurrentScope } from "@gwenjs/kit";
import { useService } from "#gwen/system";

/**
 * Write `factor` on `layer` and restore the previous factor when the current scope ends.
 * Several renderers that declare the layer all get the restored value of the first one.
 * @returns A setter that changes the factor again. The scope end restores the factor of
 * before the call, not the last one set.
 * @throws {GwenError} `RENDERER:UNKNOWN_LAYER` when no registered renderer declares `layer`.
 */
export function useLayerParallax(
  layer: string,
  factor: { x: number; y: number },
): (next: { x: number; y: number }) => void {
  const layers = useService("layerManager");
  const before = layers.getParallax(layer);
  layers.setParallax(layer, factor);
  if (before !== undefined) {
    getCurrentScope()?.onCleanup(() => {
      layers.setParallax(layer, before);
    });
  }
  return (next) => {
    layers.setParallax(layer, next);
  };
}
