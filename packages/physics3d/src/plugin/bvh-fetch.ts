/**
 * The load of a baked BVH file. A module apart from `bvh.ts`: a baked collider loads with no
 * worker, so this code must not bring the worker into an app build.
 */

import { createEngineLocal } from "#gwen/core";
import type { GwenPluginEngine } from "@gwenjs/schema";
import { GwenContextError } from "@gwenjs/kit";
import { Physics3DErrorCodes } from "../errors/codes";
import { GwenError } from "@gwenjs/schema";

/**
 * Cache mapping BVH asset URL to its in-flight or resolved fetch Promise.
 * One cache per engine. A rejected fetch is removed so a later call can retry.
 */
const bvhCaches = createEngineLocal(() => new Map<string, Promise<ArrayBuffer>>());

/**
 * Fetch a pre-baked BVH binary, deduplicating concurrent requests for the same URL.
 *
 * @param url - Absolute or relative URL to the `.bin` BVH asset.
 * @param engine - The engine whose cache to use. A service call passes its own engine.
 *   `preloadMeshCollider` passes the engine from `useEngine`.
 * @returns A Promise that resolves with the raw `ArrayBuffer`.
 * @throws {GwenError} When the HTTP response status is not OK.
 * @throws {GwenError} `CORE:ENGINE_DISPOSED` — `packages/core/src/engine/engine-local.ts:75` throws it when `disposables.closed` is true.
 * @throws {GwenError} `CORE:INVALID_ENGINE` — `packages/core/src/engine/engine-local.ts:63` throws it when `disposables.add` is not a function.
 *
 * @internal
 */
export function _fetchBvhBuffer(url: string, engine: GwenPluginEngine): Promise<ArrayBuffer> {
  const cache = bvhCaches.get(engine);
  const existing = cache.get(url);
  if (existing) return existing;
  const pending = fetch(url).then((r) => {
    if (!r.ok)
      throw new GwenError(
        Physics3DErrorCodes.BVH_LOAD_FAILED,
        `BVH fetch failed: ${r.status} ${url}.`,
      );
    return r.arrayBuffer();
  });
  cache.set(url, pending);
  void pending.then(undefined, () => {
    if (cache.get(url) === pending) cache.delete(url);
  });
  return pending;
}

/**
 * Clear the current engine's BVH fetch cache.
 *
 * Outside an engine this is a no-op.
 *
 * @internal
 */
export function _clearBvhCache(): void {
  try {
    bvhCaches.use().clear();
  } catch (error) {
    if (error instanceof GwenContextError) return;
    throw error;
  }
}
