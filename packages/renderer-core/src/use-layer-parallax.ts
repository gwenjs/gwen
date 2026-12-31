// packages/renderer-core/src/use-layer-parallax.ts
/**
 * @file useLayerParallax — set the parallax factor of a layer for the life of the current scope.
 *
 * When the scope ends, the layer gets the factor of the scope below it, or the one it had before
 * any scope wrote it. Outside a scope the write stays.
 */

import { getCurrentScope } from "@gwenjs/kit";
import { useService } from "#gwen/system";
import { ScopeOwners } from "./scope-owners.js";

type Factor = { x: number; y: number };

const owners = /* @__PURE__ */ new ScopeOwners<Factor>();

/**
 * Write `factor` on `layer` until the current scope ends. Every renderer that declares the layer gets it.
 * @returns A setter that changes the factor again.
 * @throws {GwenError} `RENDERER:UNKNOWN_LAYER` when no registered renderer declares `layer`.
 */
export function useLayerParallax(layer: string, factor: Factor): (next: Factor) => void {
  const layers = useService("layerManager");
  const put = (next: Factor): void => layers.setParallax(layer, next);
  const before = layers.getParallax(layer);
  const scope = getCurrentScope();
  if (before === undefined || scope === null) {
    put(factor); // an unknown layer throws here; outside a scope the write stays
    return put;
  }
  const claim = owners.claim(layers, layer, scope, before, put);
  claim.write({ x: factor.x, y: factor.y }, put);
  return (next) => claim.write({ x: next.x, y: next.y }, put);
}
