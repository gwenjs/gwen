import type { PhysicsGroup } from "@gwenjs/physics-core";
import type {
  BuildTilemapPhysicsChunksInput,
  Physics2DAPI,
  TilemapChunkOrchestrator,
  TilemapPhysicsChunk,
  TilemapPhysicsChunkMap,
} from "../types/index";
import { buildTilemapPhysicsChunks, patchTilemapPhysicsChunk } from "./tilemap";

function chunkIndexKey(chunkX: number, chunkY: number): string {
  return `${chunkX}:${chunkY}`;
}

function getChunk(
  map: TilemapPhysicsChunkMap,
  chunkX: number,
  chunkY: number,
): TilemapPhysicsChunk | undefined {
  return map.chunks.find((c) => c.chunkX === chunkX && c.chunkY === chunkY);
}

/** Orchestrators made on each service. Not a module count: each engine counts the same. */
const orchestratorCounts = new WeakMap<Physics2DAPI, number>();

/**
 * Create a stateful orchestrator that keeps physics tilemap chunks in sync with a
 * camera-driven visibility set.
 *
 * The orchestrator tracks which chunks are currently loaded and performs the minimum
 * diff on each `syncVisibleChunks` call: it loads newly visible chunks once and
 * unloads chunks that are no longer visible. Calling `syncVisibleChunks` multiple
 * times with the same set is a safe no-op.
 *
 * Chunk colliders are chunk-local, so runtime loading applies the chunk-grid offset
 * (`chunkX/chunkY * chunkWorldSize`, in world units) on top of the provided `origin`.
 *
 * Each orchestrator marks the keys it gives to the service (`"0:0@1"`, `"level/0:0@2"`), so two
 * of them never touch each other, even with the same source. Do not load or unload its chunks
 * by key.
 *
 * **Lifecycle:**
 * 1. Create one for each tilemap or layer.
 * 2. Call `syncVisibleChunks` every frame or on camera move.
 * 3. Call `patchChunk` for runtime terrain edits.
 * 4. Call `dispose` on scene teardown. It is a must: a new orchestrator does not take over the
 *    chunks of a dropped one, and they stay in the world.
 *
 * @param physics - Physics2D service instance.
 * @param options.source - Tilemap bake input used to build the initial chunk map.
 * @param options.initial - Pre-built chunk map. If omitted, baked from `source`.
 * @param options.origin - World origin of the entire tilemap in world units. Default `{ x: 0, y: 0 }`.
 * @param options.group - The group of each chunk it loads or patches, from `defineCollisions`.
 * @returns A {@link TilemapChunkOrchestrator} with `syncVisibleChunks`, `patchChunk`, and `dispose`.
 *
 * @example
 * ```ts
 * const orch = createTilemapChunkOrchestrator(physics, { source: tilemapInput });
 *
 * // Each frame, derive visible chunks from camera bounds:
 * orch.syncVisibleChunks(getVisibleChunks(camera));
 *
 * // On destructible tile change:
 * orch.patchChunk(cx, cy, updatedTilemapInput);
 *
 * // On scene unload:
 * orch.dispose();
 * ```
 */
export function createTilemapChunkOrchestrator(
  physics: Physics2DAPI,
  options: {
    source: BuildTilemapPhysicsChunksInput;
    initial?: TilemapPhysicsChunkMap;
    origin?: { x: number; y: number };
    group?: PhysicsGroup;
  },
): TilemapChunkOrchestrator {
  let chunkMap = options.initial ?? buildTilemapPhysicsChunks(options.source);
  const origin = options.origin ?? { x: 0, y: 0 };
  // The coordinates of each loaded chunk, with the key the service was given.
  const loaded = new Map<string, string>();
  const load = options.group && { group: options.group };
  const mark = (orchestratorCounts.get(physics) ?? 0) + 1;
  orchestratorCounts.set(physics, mark);

  // The mark is last: a baked key ends in its coordinates, so none equals a marked one.
  function marked(chunk: TilemapPhysicsChunk): TilemapPhysicsChunk {
    return { ...chunk, key: `${chunk.key}@${mark}` };
  }

  function getChunkWorldSize(): number {
    return chunkMap.chunkSizeTiles * chunkMap.tileSizePx;
  }

  return {
    syncVisibleChunks(chunks) {
      const nextVisible = new Set(chunks.map((c) => chunkIndexKey(c.chunkX, c.chunkY)));

      for (const [at, key] of loaded) {
        if (!nextVisible.has(at)) {
          physics.unloadTilemapPhysicsChunk(key);
          loaded.delete(at);
        }
      }

      for (const visible of chunks) {
        const at = chunkIndexKey(visible.chunkX, visible.chunkY);
        if (loaded.has(at)) continue;
        const chunk = getChunk(chunkMap, visible.chunkX, visible.chunkY);
        if (!chunk) continue;
        const chunkWorldSize = getChunkWorldSize();
        const worldX = origin.x + chunk.chunkX * chunkWorldSize;
        const worldY = origin.y + chunk.chunkY * chunkWorldSize;
        const own = marked(chunk);
        physics.loadTilemapPhysicsChunk(own, worldX, worldY, load);
        loaded.set(at, own.key);
      }
    },

    patchChunk(chunkX, chunkY, nextSource) {
      const previous = chunkMap;
      chunkMap = patchTilemapPhysicsChunk({
        source: nextSource,
        chunkX,
        chunkY,
        previous,
      });

      const next = getChunk(chunkMap, chunkX, chunkY);
      if (!next) return;
      if (!loaded.has(chunkIndexKey(chunkX, chunkY))) return;
      const chunkWorldSize = getChunkWorldSize();
      const worldX = origin.x + next.chunkX * chunkWorldSize;
      const worldY = origin.y + next.chunkY * chunkWorldSize;
      physics.patchTilemapPhysicsChunk(marked(next), worldX, worldY, load);
    },

    dispose() {
      for (const key of loaded.values()) {
        physics.unloadTilemapPhysicsChunk(key);
      }
      loaded.clear();
    },
  };
}
