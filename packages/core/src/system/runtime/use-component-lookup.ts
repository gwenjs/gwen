import { GwenError } from "@gwenjs/schema";

import { GwenScope } from "../../context/scope.js";
import {
  acquireComponentIndex,
  NO_COLUMNS,
  type ComponentIndex,
} from "../../engine/component-lookup.js";
import { asChunkColumns, type ChunkColumns } from "../../engine/chunk-query.js";
import { useEngine } from "../../engine/engine-local";
import { CoreErrorCodes } from "../../engine/engine-errors.js";
import type { ComponentDef } from "./define-system";

/**
 * Finds the row of one component for an entity reference, with no allocation.
 *
 * `locate` returns the row of an entity inside its chunk, or `-1`. `columns` holds
 * the column views of the chunk of the last `locate` that found a row. It is a
 * cursor: read `lookup.columns` after `locate`, and do not keep it across the next
 * `locate`, because the next entity may sit in another chunk. A `locate` that
 * returns `-1` leaves `columns` as it was. Before any hit, `columns` is empty.
 *
 * In dev, reading `columns` throws `CORE:COMPONENT_LOOKUP_STALE` when the entity storage
 * changed since the last `locate` that found a row: a component was gained or lost (this
 * includes spawning with components and destroying an entity that has some), or an entity was
 * put to sleep or woken. The check is global: a component of any type counts, not only `def`.
 * Call `locate` again, then read `columns`. While a chunk loop is open a queued change does
 * not count; once the loop closes it is applied and `columns` is stale until the next
 * `locate`. A wasm memory growth with no such change is not detected: call `locate` again
 * after anything that can grow memory. Prod builds do not check.
 */
export interface ComponentLookup<D extends ComponentDef> {
  /**
   * Row of the awake entity `(index, generation)` in `columns`, or `-1`.
   * `-1` for a destroyed entity, an old generation on a recycled index, an entity
   * without the component, a dormant entity, an index past `engine.maxEntities` and
   * the NULL reference of an entity field (both lanes 4294967295).
   */
  locate(index: number, generation: number): number;
  /**
   * Column views of the chunk of the last entity that `locate` found.
   * Dev: throws `CORE:COMPONENT_LOOKUP_STALE` after a structural change since that `locate`.
   */
  readonly columns: ChunkColumns<D>;
}

class Lookup<D extends ComponentDef> implements ComponentLookup<D> {
  private cursor: ChunkColumns<D> = asChunkColumns<D>(NO_COLUMNS);
  /** Dev only: storage generation at the last `locate` that found a row. `null` before any hit. */
  private located: number | null = null;

  constructor(private readonly index: ComponentIndex) {}

  get columns(): ChunkColumns<D> {
    if (__GWEN_DEV__) {
      if (this.located !== null && this.located !== this.index.storageGeneration()) {
        throw new GwenError(
          CoreErrorCodes.COMPONENT_LOOKUP_STALE,
          "lookup.columns was read after entities changed since the last locate. Call locate again before reading columns.",
          {
            composable: "useComponentLookup",
            hint: __GWEN_DEV__
              ? "Read lookup.columns again after spawning or destroying entities."
              : undefined,
          },
        );
      }
    }
    return this.cursor;
  }

  locate(index: number, generation: number): number {
    const row = this.index.locate(index, generation);
    if (row >= 0) {
      this.cursor = asChunkColumns<D>(this.index.hit);
      if (__GWEN_DEV__) this.located = this.index.refreshedGeneration();
    }
    return row;
  }

  release(): void {
    this.index.release();
  }
}

/**
 * Resolves an entity reference (a `Types.entity` field) to a row of `def`.
 *
 * Use it in a system or an actor next to `useQuery`: read `refs.index[row]` and
 * `refs.generation[row]` from the chunk, call `locate`, then read `lookup.columns`.
 * It never logs `CORE:QUERY_PER_ENTITY_PATH`.
 *
 * One index per engine and component serves every lookup of that component. It
 * rebuilds when the entity storage changes (any entity gains or loses a component of any
 * type, is destroyed with components, goes dormant or wakes) and when wasm memory grows.
 * Between rebuilds `locate` and `columns` allocate nothing. In dev, `columns` throws
 * `CORE:COMPONENT_LOOKUP_STALE` once the storage changed since the last hit; call `locate`
 * again. A memory growth with no storage change is not detected. A dormant entity is not
 * found. A `locate` that rebuilds the index can grow wasm memory and detach the views you
 * took before it, so take `chunk.get(Def)` again after it; the example reads `refs` and `pos` that way. The wasm query behind the index is released when the last scope that asked
 * for it ends; a lookup made with no scope (`engine.run`) lives until `engine.stop()`.
 *
 * @param def - The component to look entities up in.
 * @returns A cursor over the chunks of `def`.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` if called outside an engine context.
 *
 * @example
 * ```ts
 * defineSystem(() => {
 *   const followers = useQuery([Follower, Position])
 *   const lookup = useComponentLookup(Position)
 *   onUpdate(() => {
 *     for (const chunk of followers) {
 *       for (let row = 0; row < chunk.count; row++) {
 *         const refs = chunk.get(Follower).target
 *         const at = lookup.locate(refs.index[row] ?? 0, refs.generation[row] ?? 0)
 *         if (at < 0) continue
 *         const pos = chunk.get(Position)
 *         pos.x[row] = lookup.columns.x[at] ?? 0
 *       }
 *     }
 *   })
 * })
 * ```
 */
export function useComponentLookup<D extends ComponentDef>(def: D): ComponentLookup<D> {
  const engine = useEngine("useComponentLookup");
  const lookup = new Lookup<D>(acquireComponentIndex(engine, def));
  GwenScope.current()?.onCleanup(() => {
    lookup.release();
  });
  return lookup;
}
