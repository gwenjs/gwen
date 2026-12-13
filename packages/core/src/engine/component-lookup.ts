import { uncheckedAt } from "@gwenjs/kit";
import type { ComponentDef } from "@gwenjs/schema";
import { buildColumns, planQuery, type DefPlan } from "./chunk-query.js";
import { laneArray, type LaneArray, type ViewableLaneKind } from "./chunk-lanes.js";
import { componentRegistryFor } from "./engine-component-registry.js";
import { createEngineLocal } from "./engine-local.js";
import type { WasmBridgeImpl } from "../bridge/wasm-bridge.js";
import type { GwenEngineHooksFacet, GwenEngineConfigFacet } from "./types/engine.js";
import type { GwenPluginEngine } from "@gwenjs/schema";

type EngineParts = GwenPluginEngine & GwenEngineHooksFacet & GwenEngineConfigFacet;

/** Columns of one chunk, keyed by field name. Shape comes from the schema at run time. */
export type ColumnRecord = Record<string, unknown>;

/** No chunk located yet. */
export const NO_COLUMNS: ColumnRecord = Object.freeze({});

/** What a bridge without linear memory reads: no chunk. */
const NO_BYTES = new ArrayBuffer(0);

/**
 * Row of every awake entity that has one component, by entity index.
 *
 * One wasm query on that component feeds it. It rebuilds when the storage
 * generation moves (an add, a remove, a destroy or a dormancy toggle) and when
 * wasm memory grows. A rebuild stamps each awake row with a new epoch, so a
 * slot that lost the component never matches again and nothing is cleared.
 * Once warm, `locate` and the column records allocate nothing. It costs 16 bytes per
 * entity slot per (engine, component); a chunk's views rebuild when its row count changes.
 * A second definition with the same name and lanes but other field names is not detected.
 */
export class ComponentIndex {
  /** Columns of the chunk of the last `locate` that found a row. */
  hit: ColumnRecord = NO_COLUMNS;

  private refs = 0;
  private handle: number | null;
  private epoch = 1;
  private generation = -1;
  private buffer: ArrayBufferLike | null = null;
  private words: Uint32Array<ArrayBufferLike> = new Uint32Array(0);
  private readonly plan: DefPlan;
  private readonly kinds: readonly ViewableLaneKind[];
  private readonly rows: Uint32Array;
  private readonly chunkOf: Uint32Array;
  private readonly generations: Uint32Array;
  private readonly stamps: Uint32Array;
  private readonly lanes: LaneArray[][] = [];
  private readonly records: ColumnRecord[] = [];

  constructor(
    private readonly engine: EngineParts,
    private readonly bridge: WasmBridgeImpl,
    def: ComponentDef,
    typeId: number,
    private readonly forget: () => void,
  ) {
    const planned = planQuery([def]);
    this.plan = uncheckedAt(planned.plans, 0); // boundary: one definition in, one plan out
    this.kinds = planned.kinds;
    this.handle = bridge.registerQuery(Uint32Array.of(typeId));
    const capacity = engine.maxEntities;
    this.rows = new Uint32Array(capacity);
    this.chunkOf = new Uint32Array(capacity);
    this.generations = new Uint32Array(capacity);
    this.stamps = new Uint32Array(capacity);
  }

  /** The storage generation now. A lookup reads it in dev to detect a stale `columns`. */
  storageGeneration(): number {
    return this.bridge.storageGeneration();
  }

  /** The storage generation the last `locate` call left the index at. No wasm call. */
  refreshedGeneration(): number {
    return this.generation;
  }

  /** One more lookup uses this index. */
  acquire(): void {
    this.refs += 1;
  }

  /** The lookup is gone. The last one frees the wasm query. */
  release(): void {
    this.refs -= 1;
    if (this.refs > 0) return;
    this.forget();
    this.free();
  }

  /** Free the wasm query. A second call does nothing. */
  free(): void {
    const handle = this.handle;
    this.handle = null;
    if (handle !== null && this.bridge.isActive()) this.bridge.releaseQuery(handle);
  }

  /**
   * In-chunk row of the awake entity `(index, generation)`, or `-1`.
   * `-1` for a destroyed entity, an old generation, an entity without the
   * component, a dormant row, an index past capacity and the NULL reference.
   * On a hit, `hit` holds the columns of its chunk. A call may rebuild the index and grow
   * wasm memory: re-read chunk views obtained before it.
   */
  locate(index: number, generation: number): number {
    if (this.handle === null) return -1;
    this.refresh(this.handle);
    if (this.stamps[index] !== this.epoch || this.generations[index] !== generation) return -1;
    this.hit = uncheckedAt(this.records, uncheckedAt(this.chunkOf, index)); // boundary: the stamp matched, so this slot was written by the last rebuild
    return uncheckedAt(this.rows, index);
  }

  private refresh(handle: number): void {
    const generation = this.bridge.storageGeneration();
    const buffer = this.memoryBuffer();
    if (generation === this.generation && buffer === this.buffer) return;
    this.rebuild(handle);
  }

  private memoryBuffer(): ArrayBufferLike {
    return this.engine.memory.linearMemory()?.buffer ?? NO_BYTES;
  }

  private rebuild(handle: number): void {
    const table = this.bridge.queryChunks(handle) >>> 2;
    // Read after the call: building the table can grow memory.
    const generation = this.bridge.storageGeneration();
    const buffer = this.memoryBuffer();
    if (buffer !== this.buffer) this.words = new Uint32Array(buffer);
    const words = this.words;
    this.epoch += 1;
    this.generation = generation;
    this.buffer = buffer;
    const chunkCount = words[table] ?? 0;
    const stride = words[table + 2] ?? 0;
    for (let chunk = 0; chunk < chunkCount; chunk += 1) {
      const base = table + 4 + chunk * stride;
      const count = uncheckedAt(words, base + 1);
      const indexes = uncheckedAt(words, base + 2) >>> 2;
      const generations = uncheckedAt(words, base + 3) >>> 2;
      for (let row = 0; row < count; row += 1) {
        const slot = uncheckedAt(words, indexes + row);
        this.rows[slot] = row;
        this.chunkOf[slot] = chunk;
        this.generations[slot] = uncheckedAt(words, generations + row);
        this.stamps[slot] = this.epoch;
      }
      this.viewChunk(chunk, base + 4, count, buffer);
    }
  }

  /** Keep the column record of a chunk while its lanes still point at the same bytes. */
  private viewChunk(
    chunk: number,
    firstLane: number,
    count: number,
    buffer: ArrayBufferLike,
  ): void {
    const kept = this.lanes[chunk];
    if (kept !== undefined && sameBytes(kept, this.words, firstLane, count)) return;
    const fresh: LaneArray[] = [];
    for (let lane = 0; lane < this.kinds.length; lane += 1) {
      const kind = uncheckedAt(this.kinds, lane);
      fresh.push(laneArray(kind, buffer, uncheckedAt(this.words, firstLane + lane), count));
    }
    this.lanes[chunk] = fresh;
    this.records[chunk] = buildColumns(this.plan, fresh);
  }
}

/** Every lane view starts at the table pointer and holds `count` rows. A grown memory detaches a view, so it fails this. */
function sameBytes(
  kept: readonly LaneArray[],
  words: Uint32Array,
  firstLane: number,
  count: number,
): boolean {
  for (let lane = 0; lane < kept.length; lane += 1) {
    const array = uncheckedAt(kept, lane);
    if (array.byteOffset !== uncheckedAt(words, firstLane + lane) || array.length !== count) {
      return false;
    }
  }
  return true;
}

/** One index per (engine, component name): the second lookup of a component shares it. */
const indexes = createEngineLocal(
  () => new Map<string, ComponentIndex>(),
  (map) => {
    for (const index of map.values()) index.free();
    map.clear();
  },
);

/**
 * The index of `def` for this engine, created on first use. The caller owes one `release()`.
 * Every call registers `def`: other lanes under the same name throw `CORE:COMPONENT_LAYOUT_INVALID`.
 */
export function acquireComponentIndex(engine: EngineParts, def: ComponentDef): ComponentIndex {
  const typeId = componentRegistryFor(engine).getOrRegister(def);
  const map = indexes.get(engine);
  let index = map.get(def.name);
  if (index === undefined) {
    const created = new ComponentIndex(engine, engine.inject("wasm:bridge"), def, typeId, () => {
      map.delete(def.name);
    });
    map.set(def.name, created);
    index = created;
  }
  index.acquire();
  return index;
}
