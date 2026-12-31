import type { ChunkColumns, Query, QueryChunk } from "@gwenjs/schema";
import type { ComponentDef, EntityAccessor, LiveQuery } from "@gwenjs/schema";

export type { ChunkColumns, Query, QueryChunk } from "@gwenjs/schema";
export { asChunkColumns, buildColumns, planQuery } from "./chunk-plan.js";
export type { DefPlan } from "./chunk-plan.js";
import { createEntityId, type EntityId } from "../types/entity.js";
import { rememberQueryEngine, warnPerEntityPath } from "./engine-internals.js";
import { componentRegistryFor } from "./engine-component-registry.js";
import { chunkLaneViews, type LaneArray, type ViewableLaneKind } from "./chunk-lanes.js";
import type { WasmBridgeImpl } from "../bridge/wasm-bridge.js";
import {
  asChunkColumns,
  buildColumns,
  planQuery,
  sameLaneSlice,
  type DefPlan,
} from "./chunk-plan.js";
import { queryInvalid, SearchableQuery } from "./query-find.js";

import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "./types/engine.js";
import type { GwenPluginEngine } from "@gwenjs/schema";

type EngineParts5 = GwenPluginEngine & GwenEngineHooksFacet & GwenEngineStatsFacet;

interface QueryBridge {
  isActive(): boolean;
  registerQuery(typeIds: Uint32Array): number;
  queryChunks(query: number): number;
  releaseQuery(query: number): void;
}

interface ChunkLoop {
  enter(): void;
  leave(): void;
}

const releases = new WeakMap<object, () => void>();

/** Drop the wasm handle. A second call does nothing. */
export function releaseChunkQuery(query: object): void {
  releases.get(query)?.();
}

export function createChunkQuery<const C extends readonly ComponentDef[]>(
  engine: EngineParts5,
  bridge: WasmBridgeImpl,
  components: C,
  each: () => LiveQuery<EntityAccessor<C>>,
  loop: ChunkLoop,
): Query<C> {
  const query = new ChunkQuery(engine, bridge, components, each, loop);
  releases.set(query, () => {
    query.release();
  });
  return query;
}

class ChunkCursor<C extends readonly ComponentDef[]> {
  epoch = 0;
  count = 0;
  private stale = true;
  private viewIndex = 0;
  private readonly columns: unknown[] = [];
  private readonly columnLanes: (readonly LaneArray[])[] = [];

  constructor(
    private readonly owner: ChunkQuery<C>,
    private readonly plans: readonly DefPlan[],
    private readonly components: C,
  ) {}

  close(): void {
    this.stale = true;
    this.epoch += 1;
  }

  bind(viewIndex: number, count: number): void {
    this.stale = false;
    this.epoch += 1;
    this.viewIndex = viewIndex;
    this.count = count;
  }

  accepts(epoch: number): boolean {
    return epoch === this.epoch && !this.stale && !this.owner.released;
  }

  buffer(): ArrayBufferLike {
    return this.owner.buffer();
  }

  get<D extends C[number]>(def: D): ChunkColumns<D> {
    this.guard();
    const defIndex = this.components.indexOf(def);
    const plan = defIndex < 0 ? undefined : this.plans[defIndex];
    if (plan === undefined) throw queryInvalid("QueryChunk.get");
    const view = this.owner.viewAt(this.viewIndex);
    const lanes = view.lanes;
    const cached = this.columnLanes[defIndex];
    const record = this.columns[defIndex];
    if (record !== undefined && cached !== undefined && sameLaneSlice(cached, lanes, plan)) {
      return asChunkColumns<D>(record);
    }
    const built = buildColumns(plan, lanes);
    const slice: LaneArray[] = [];
    for (let lane = 0; lane < plan.laneCount; lane += 1) {
      const array = lanes[plan.laneStart + lane];
      if (array !== undefined) slice.push(array);
    }
    this.columnLanes[defIndex] = slice;
    this.columns[defIndex] = built;
    return asChunkColumns<D>(built);
  }

  private guard(): void {
    if (this.stale || this.owner.released) {
      throw queryInvalid("QueryChunk.get");
    }
  }
}

/**
 * `count`, `get` and `entityId` keep the promise of {@link QueryChunk} for all of 1.x: they call
 * no wasm export. A published kit reads its columns once per chunk on that promise.
 */
class ChunkStep<C extends readonly ComponentDef[]> implements QueryChunk<C> {
  private epoch = 0;
  private rowCount = 0;
  private indexPtr = 0;
  private generationPtr = 0;
  private idBuffer: ArrayBufferLike | null = null;
  private indexes: Uint32Array | null = null;
  private generations: Uint32Array | null = null;
  private indexCopy = new Uint32Array(0);
  private generationCopy = new Uint32Array(0);
  /** `ids[row]` is the id of `indexCopy[row]` and `generationCopy[row]`, or `undefined`. */
  private readonly ids: (EntityId | undefined)[] = [];

  constructor(private readonly cursor: ChunkCursor<C>) {}

  capture(count: number, indexPtr: number, generationPtr: number): void {
    this.epoch = this.cursor.epoch;
    this.rowCount = count;
    this.indexPtr = indexPtr;
    this.generationPtr = generationPtr;
  }

  get count(): number {
    return this.rowCount;
  }

  get<D extends C[number]>(def: D): ChunkColumns<D> {
    this.guard("QueryChunk.get");
    return this.cursor.get(def);
  }

  readonly entityId = (row: number): EntityId => {
    this.guard("QueryChunk.entityId");
    if (row < 0 || row >= this.rowCount) throw queryInvalid("QueryChunk.entityId");
    this.ensureLive();
    const indexes = this.indexes;
    const generations = this.generations;
    if (indexes === null || generations === null) {
      throw queryInvalid("QueryChunk.entityId");
    }
    const index = indexes[row] ?? 0;
    const generation = generations[row] ?? 0;
    const cached = this.ids[row];
    if (
      cached !== undefined &&
      this.indexCopy[row] === index &&
      this.generationCopy[row] === generation
    ) {
      return cached;
    }
    this.indexCopy[row] = index;
    this.generationCopy[row] = generation;
    const id = createEntityId(index, generation);
    this.ids[row] = id;
    return id;
  };

  private guard(composable: string): void {
    if (!this.cursor.accepts(this.epoch)) throw queryInvalid(composable);
  }

  private ensureLive(): void {
    const memory = this.cursor.buffer();
    const indexes = this.indexes;
    const generations = this.generations;
    if (
      indexes !== null &&
      generations !== null &&
      this.idBuffer === memory &&
      indexes.byteOffset === this.indexPtr &&
      generations.byteOffset === this.generationPtr &&
      indexes.length === this.rowCount &&
      generations.length === this.rowCount
    ) {
      return;
    }

    this.idBuffer = memory;
    const nextIndexes = new Uint32Array(memory, this.indexPtr, this.rowCount);
    const nextGenerations = new Uint32Array(memory, this.generationPtr, this.rowCount);
    this.indexes = nextIndexes;
    this.generations = nextGenerations;
    // The copies keep their values when they grow, and never shrink. An empty copy would hold 0,
    // the index and generation of the first entity, under the id of another one.
    if (this.indexCopy.length < this.rowCount) {
      const indexCopy = new Uint32Array(this.rowCount);
      const generationCopy = new Uint32Array(this.rowCount);
      indexCopy.set(this.indexCopy);
      generationCopy.set(this.generationCopy);
      this.indexCopy = indexCopy;
      this.generationCopy = generationCopy;
    }
    if (this.ids.length !== this.rowCount) this.ids.length = this.rowCount;
    for (let row = 0; row < this.rowCount; row += 1) {
      const index = nextIndexes[row] ?? 0;
      const generation = nextGenerations[row] ?? 0;
      if (
        this.ids[row] !== undefined &&
        this.indexCopy[row] === index &&
        this.generationCopy[row] === generation
      ) {
        continue;
      }
      this.indexCopy[row] = index;
      this.generationCopy[row] = generation;
      this.ids[row] = createEntityId(index, generation);
    }
  }
}

class ChunkIter<C extends readonly ComponentDef[]> implements Iterator<QueryChunk<C>> {
  private position = -1;
  private chunkCount = 0;
  private running = false;
  /** True after `reset` until the loop ends or `return()` runs. One leave per enter. */
  private held = false;
  private stride = 0;
  private readonly tableWords: number[] = [];
  private readonly steps: ChunkStep<C>[] = [];
  private headerView: Uint32Array | null = null;
  private tableView: Uint32Array | null = null;
  private tableBuffer: ArrayBufferLike | null = null;
  private tablePtr = 0;
  /** Yield and return stay as two objects: `IteratorResult` is a union of distinct shapes. */
  private readonly yielded: IteratorYieldResult<QueryChunk<C>>;
  private readonly finished: IteratorReturnResult<undefined> = { done: true, value: undefined };

  constructor(
    private readonly owner: ChunkQuery<C>,
    private readonly chunk: ChunkCursor<C>,
  ) {
    this.yielded = { done: false, value: this.stepAt(0) };
  }

  get isRunning(): boolean {
    return this.running;
  }

  reset(): void {
    this.position = -1;
    this.chunkCount = 0;
    this.running = true;
    this.chunk.close();
    if (this.held) return;
    this.held = true;
    this.owner.enterLoop();
  }

  next(): IteratorResult<QueryChunk<C>, undefined> {
    try {
      if (this.owner.released) throw queryInvalid("useQuery");
      if (this.position < 0) this.load();
    } catch (error) {
      this.finish(); // `for...of` does not call `return()` when `next()` itself throws.
      throw error;
    }
    if (this.position < 0) this.position = 0;
    else this.chunk.close();
    if (this.position >= this.chunkCount) {
      this.finish();
      return this.finished;
    }
    const base = this.position * 4;
    const count = this.tableWords[base + 1] ?? 0;
    const indexPtr = this.tableWords[base + 2] ?? 0;
    const generationPtr = this.tableWords[base + 3] ?? 0;
    this.chunk.bind(this.position, count);
    const step = this.stepAt(this.position);
    step.capture(count, indexPtr, generationPtr);
    this.position += 1;
    this.yielded.value = step;
    return this.yielded;
  }

  return(): IteratorResult<QueryChunk<C>, undefined> {
    this.finish();
    return this.finished;
  }

  /** `for...of` calls `return()` on break or throw, and not when `next()` ends the loop. */
  private finish(): void {
    const open = this.held;
    this.running = false;
    this.chunk.close();
    if (!open) return;
    this.held = false;
    this.owner.leaveLoop();
  }

  private stepAt(index: number): ChunkStep<C> {
    const existing = this.steps[index];
    if (existing !== undefined) return existing;
    const created = new ChunkStep(this.chunk);
    this.steps[index] = created;
    return created;
  }

  private load(): void {
    const ptr = this.owner.readTable();
    if (ptr === 0) {
      this.chunkCount = 0;
      return;
    }
    const memory = this.owner.buffer();
    const header = this.headerAt(memory, ptr);
    this.chunkCount = header[0] ?? 0;
    this.stride = header[2] ?? 0;
    const words = this.tableWords;
    words.length = this.chunkCount * 4;
    if (this.chunkCount === 0 || this.stride < 4) {
      this.chunkCount = 0;
      return;
    }
    const tableLen = 4 + this.chunkCount * this.stride;
    const table = this.tableAt(memory, ptr, tableLen);
    for (let index = 0; index < this.chunkCount; index += 1) {
      const src = 4 + index * this.stride;
      const dest = index * 4;
      words[dest] = table[src] ?? 0;
      words[dest + 1] = table[src + 1] ?? 0;
      words[dest + 2] = table[src + 2] ?? 0;
      words[dest + 3] = table[src + 3] ?? 0;
    }
  }

  private headerAt(memory: ArrayBufferLike, ptr: number): Uint32Array {
    const header = this.headerView;
    if (
      header !== null &&
      this.tableBuffer === memory &&
      this.tablePtr === ptr &&
      header.byteOffset === ptr
    ) {
      return header;
    }
    const created = new Uint32Array(memory, ptr, 4);
    this.headerView = created;
    this.tableBuffer = memory;
    this.tablePtr = ptr;
    this.tableView = null;
    return created;
  }

  private tableAt(memory: ArrayBufferLike, ptr: number, tableLen: number): Uint32Array {
    const table = this.tableView;
    if (
      table !== null &&
      table.buffer === memory &&
      table.byteOffset === ptr &&
      table.length === tableLen
    ) {
      return table;
    }
    const created = new Uint32Array(memory, ptr, tableLen);
    this.tableView = created;
    return created;
  }
}

class ChunkQuery<C extends readonly ComponentDef[]> extends SearchableQuery<C> implements Query<C> {
  private handle: number | null = null;
  private readonly plans: readonly DefPlan[];
  private readonly kinds: readonly ViewableLaneKind[];
  private readonly components: C;
  private readonly primary: ChunkIter<C>;
  /** Iterators of the loops opened while `primary` runs. An idle one is reused. */
  private readonly nested: ChunkIter<C>[] = [];
  private tablePtr = 0;

  constructor(
    private readonly engine: EngineParts5,
    private readonly bridge: QueryBridge,
    components: C,
    private readonly readEach: () => LiveQuery<EntityAccessor<C>>,
    private readonly loop: ChunkLoop,
  ) {
    super();
    this.components = components;
    const planned = planQuery(components);
    this.plans = planned.plans;
    this.kinds = planned.kinds;
    if (components.length > 0) {
      const registry = componentRegistryFor(engine);
      const ids = new Uint32Array(components.length);
      for (let index = 0; index < components.length; index += 1) {
        const def = components[index];
        if (def === undefined) continue;
        ids[index] = registry.getOrRegister(def);
      }
      this.handle = bridge.registerQuery(ids);
    }
    this.primary = new ChunkIter(this, new ChunkCursor(this, this.plans, components));
    rememberQueryEngine(this, engine);
  }

  get count(): number {
    if (this.released) throw queryInvalid("Query.count");
    if (this.handle === null) return 0;
    const ptr = this.readTable();
    const header = new Uint32Array(this.buffer(), ptr, 4);
    return header[3] ?? 0;
  }

  enterLoop(): void {
    this.loop.enter();
  }

  leaveLoop(): void {
    this.loop.leave();
  }

  readonly each = (): LiveQuery<EntityAccessor<C>> => {
    if (this.released) throw queryInvalid("Query.each");
    warnPerEntityPath(this.engine, "Query.each");
    return this.readEach();
  };

  [Symbol.iterator](): Iterator<QueryChunk<C>> {
    if (this.released) throw queryInvalid("useQuery");
    const iter = this.primary.isRunning ? this.idleNested() : this.primary;
    iter.reset();
    return iter;
  }

  private idleNested(): ChunkIter<C> {
    for (const iter of this.nested) if (!iter.isRunning) return iter;
    const created = new ChunkIter(this, new ChunkCursor(this, this.plans, this.components));
    this.nested.push(created);
    return created;
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    const handle = this.handle;
    this.handle = null;
    if (handle !== null && this.bridge.isActive()) this.bridge.releaseQuery(handle);
  }

  readTable(): number {
    if (this.released) throw queryInvalid();
    if (this.handle === null) return 0;
    const ptr = this.bridge.queryChunks(this.handle);
    if (ptr <= 0) throw queryInvalid();
    this.tablePtr = ptr;
    return ptr;
  }

  viewAt(index: number): { readonly lanes: readonly LaneArray[] } {
    const views = chunkLaneViews(this.engine, this.tablePtr, this.kinds);
    const view = views[index];
    if (view === undefined) throw queryInvalid();
    return view;
  }

  buffer(): ArrayBufferLike {
    const memory = this.engine.memory.linearMemory();
    if (memory === null) throw queryInvalid();
    return memory.buffer;
  }
}
