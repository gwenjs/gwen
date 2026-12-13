// ─── BVH fetch cache (one map per engine) ───────────────────────────────────────

import { createEngineLocal, useEngine } from "#gwen/core";
import type { GwenPluginEngine } from "@gwenjs/schema";
import { GwenContextError } from "@gwenjs/kit";
import { Physics3DErrorCodes } from "../errors/codes";
import { GwenError } from "@gwenjs/schema";
import type { GlbPath } from "../types/colliders";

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

// ─── BVH worker (module-level — lazy singleton) ───────────────────────────────

/**
 * Minimum triangle count at which the async BVH worker is preferred over the
 * synchronous `physics3d_add_mesh_collider` path.
 *
 * 500 triangles is empirically where the synchronous Rapier QBVH construction
 * time exceeds ~1 ms on mid-range hardware, risking a visible frame spike on
 * the first collider add. Below this threshold the sync path is cheaper because
 * it avoids Worker instantiation and message-passing overhead.
 */
export const BVH_WORKER_THRESHOLD = 500;

/** Lazy BVH worker singleton — created on first large-mesh collider add. */
let _bvhWorker: Worker | null = null;

/** Monotonically-increasing job id for the BVH worker. */
let _bvhWorkerNextId = 0;

/** Pending BVH worker callbacks keyed by job id. */
export const _bvhWorkerCallbacks = new Map<
  number,
  {
    resolve: (bytes: Uint8Array) => void;
    reject: (err: unknown) => void;
    timeoutId: ReturnType<typeof setTimeout>;
  }
>();

/** Get (or lazily create) the module-level BVH worker. */
export function getBvhWorker(): Worker {
  if (!_bvhWorker) {
    _bvhWorker = new Worker(new URL("./bvh-worker.ts", import.meta.url), { type: "module" });
    _bvhWorker.onmessage = ({
      data,
    }: MessageEvent<{ id: number; bvhBytes: Uint8Array | null; error: string | null }>) => {
      const cb = _bvhWorkerCallbacks.get(data.id);
      if (!cb) return;
      clearTimeout(cb.timeoutId);
      _bvhWorkerCallbacks.delete(data.id);
      if (data.error || !data.bvhBytes) {
        const detail = data.error ?? "BVH worker returned an empty result";
        const ended = detail.endsWith(".") || detail.endsWith("?") || detail.endsWith("!");
        cb.reject(
          new GwenError(Physics3DErrorCodes.BVH_LOAD_FAILED, ended ? detail : `${detail}.`),
        );
      } else {
        cb.resolve(data.bvhBytes);
      }
    };
  }
  return _bvhWorker;
}

/** Get the next job ID for a BVH worker job. */
export function getNextBvhJobId(): number {
  return _bvhWorkerNextId++;
}

/**
 * Register a custom callback for a BVH job with automatic timeout handling.
 *
 * @param id - Job ID (from getNextBvhJobId)
 * @param resolve - Callback when BVH worker succeeds
 * @param reject - Callback when BVH worker fails or times out
 * @param timeoutMs - Timeout in milliseconds (default: 30s)
 *
 * @internal
 */
export function registerBvhCallback(
  id: number,
  resolve: (bytes: Uint8Array) => void,
  reject: (err: unknown) => void,
  timeoutMs: number = 30_000,
): void {
  const timeoutId = setTimeout(() => {
    _bvhWorkerCallbacks.delete(id);
    reject(
      new GwenError(
        Physics3DErrorCodes.BVH_WORKER_TIMEOUT,
        `BVH worker did not respond within ${timeoutMs}ms.`,
      ),
    );
  }, timeoutMs);
  _bvhWorkerCallbacks.set(id, { resolve, reject, timeoutId });
}

export function queueBvhJob(vertices: Float32Array, indices: Uint32Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const id = getNextBvhJobId();
    const timeoutId = setTimeout(() => {
      _bvhWorkerCallbacks.delete(id);
      reject(
        new GwenError(
          Physics3DErrorCodes.BVH_WORKER_TIMEOUT,
          "BVH worker did not respond within 30s.",
        ),
      );
    }, 30_000);
    _bvhWorkerCallbacks.set(id, { resolve, reject, timeoutId });
    getBvhWorker().postMessage({ id, vertices, indices });
  });
}

// ─── preloadMeshCollider — open-world BVH streaming ──────────────────────────

/**
 * Handle for a preloaded BVH binary asset.
 *
 * @see {@link preloadMeshCollider}
 */
export interface PreloadedBvhHandle {
  /** Current fetch state of the BVH binary. */
  status: "loading" | "ready" | "error";
  /** The URL being fetched. */
  url: string;
  /**
   * Resolves when the binary is in memory and ready for instant collider creation.
   * Already resolved when `status === 'ready'`.
   */
  ready: Promise<void>;
  /**
   * Cached `ArrayBuffer` once loaded. `useMeshCollider` does not read it: the collider takes
   * the same bytes from the per-engine fetch cache.
   * @internal
   */
  _buffer?: ArrayBuffer;
}

/**
 * Start fetching a pre-baked BVH binary before the actor that needs it is spawned.
 *
 * Useful for open-world streaming: preload Zone 2 while the player is still in Zone 1.
 * The returned handle can be passed directly to `useMeshCollider(handle, options?)`, with the
 * friction, restitution, material, sensor, layer, mask and offsets of the collider. The
 * collider fetches the url again through the same per-engine cache, so a preloaded file
 * costs no second network round-trip.
 *
 * @param path - A relative `.glb` path, as a string literal or a `const` binding of one (`./` or `../`). With
 *   `vite.bvhPrebake` on, the build bakes the file and replaces the path with the url of the
 *   baked `.bin`: the call that runs is the url form.
 * @param options - `mesh` names the mesh to bake (omitted: the first triangle mesh of the
 *   file). It is the only option, and only the path form takes it.
 * @param url - URL of a baked `.bin` BVH file that you serve (for example from `public/`). A url
 *   whose path ends with `.glb` is refused.
 * @returns A {@link PreloadedBvhHandle} whose `ready` Promise resolves once the
 *   binary is in memory.
 * @throws {GwenError} `PHYSICS3D:INVALID_SHAPE` when a url whose path (before any `?` or `#`)
 *   ends with `.glb` reaches the call: the build did not rewrite it. This check runs first,
 *   so it throws with no engine current and starts no fetch.
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` when no engine is current.
 *
 * @example
 * ```typescript
 * // The call needs a current engine. `engine.run` or a `defineActor` factory.
 * // The build bakes the .glb (vite.bvhPrebake) and replaces the path with the baked url, under Vite `base`.
 * const zone1Bvh = engine.run(() => preloadMeshCollider('./models/zone1.glb', { mesh: 'Ground' }))
 * // A baked file that you serve.
 * const zone2Bvh = engine.run(() => preloadMeshCollider('/bvh/zone2.bin'))
 *
 * // Later, when the player approaches Zone 2
 * const Zone2Terrain = defineActor(Zone2Prefab, () => {
 *   useStaticBody()
 *   useMeshCollider(zone2Bvh, { friction: 0.8, layer: 'ground' }) // no second fetch
 * })
 * ```
 *
 * @since 2.0.0
 */
export function preloadMeshCollider(path: GlbPath, options?: { mesh?: string }): PreloadedBvhHandle;
export function preloadMeshCollider(url: string): PreloadedBvhHandle;
export function preloadMeshCollider(url: string, _options?: { mesh?: string }): PreloadedBvhHandle {
  // A url whose path ends with .glb reaches this line when the build did not rewrite a relative path,
  // or when the caller wrote a .glb url the build never rewrites (absolute, remote, uppercase).
  // This guard comes first: it must throw before useEngine and before any fetch.
  if (/\.glb$/i.test(url.replace(/[?#].*$/s, ""))) {
    throw new GwenError(
      Physics3DErrorCodes.INVALID_SHAPE,
      `A .glb path reached preloadMeshCollider at run time: "${url}". Only the build turns a relative .glb path into a baked url.`,
      {
        composable: "preloadMeshCollider",
        hint: __GWEN_DEV__
          ? "Set vite.bvhPrebake to true in the physics3d module options and pass a relative string literal path, or pass the url of a baked .bin you serve."
          : undefined,
      },
    );
  }
  const engine = useEngine("preloadMeshCollider");
  const handle: PreloadedBvhHandle = {
    status: "loading",
    url,
    ready: Promise.resolve(),
  };

  handle.ready = _fetchBvhBuffer(url, engine)
    .then((ab) => {
      handle._buffer = ab;
      handle.status = "ready";
    })
    .catch(() => {
      handle.status = "error";
    });

  return handle;
}
