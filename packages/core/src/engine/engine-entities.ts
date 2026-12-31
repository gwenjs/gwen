import type {
  ComponentDefinition,
  ComponentSchema,
  InferComponent,
  SchemaLayout,
} from "../schema.js";
import { createEntityId, entityGeneration, entityIndex, type EntityId } from "../types/entity.js";
import type { ComponentDef, EntityAccessor, LiveQuery } from "@gwenjs/schema";
import { createChunkQuery, releaseChunkQuery, type Query } from "./chunk-query.js";
import { EntityComponentRows } from "./entity-component-rows.js";
import { createEntityDeferral, type EntityDeferral } from "./entity-deferral.js";
import { EntityIdMirror } from "./entity-id-mirror.js";
import {
  EntityOpQueue,
  OP_ADD,
  OP_DESTROY,
  OP_DORMANT,
  OP_REMOVE,
  type EntityOpApplier,
} from "./entity-op-queue.js";
import { EntityQueries } from "./entity-queries.js";
import { bindEntityTrace } from "./entity-trace.js";
import type { GwenWasmError } from "../core/error-classes/wasm.js";
import { componentRegistryFor } from "./engine-component-registry.js";
import { componentStaging } from "./chunk-lanes.js";
import type { StringPoolManager } from "../utils/string-pool.js";
import type { WasmBridgeImpl } from "../bridge/wasm-bridge.js";
import { stringPoolFor } from "./string-pool-for.js";
import { unwrapEngine } from "./engine-local.js";
import { hasKey } from "../utils/guards.js";

import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "./types/engine.js";
import type { GwenPluginEngine } from "@gwenjs/schema";

type EngineParts6 = GwenPluginEngine & GwenEngineHooksFacet & GwenEngineStatsFacet;

/**
 * `createEntity`, `addComponent`, `removeComponent`, and `destroyEntity` call
 * `assertState` before they change storage. The facade passes `_assertNotFaulted`.
 * `emitDestroy` is the facade's entity:destroy fan-out.
 * `emitSpawn` and `emitBulkSpawn` are the entity:spawn fan-out.
 */
export interface EngineEntitiesDeps {
  maxEntities: number;
  assertState: (method: string) => void;
  emitDestroy: (id: EntityId) => unknown;
  emitSpawn: (id: EntityId) => void;
  emitBulkSpawn: (spawned: Uint32Array, generations: Uint32Array) => void;
  /** `entitySpawn` is listeners plus spies. Zero skips the spawn call. */
  hookCounts: { entitySpawn: number };
  reportInconsistent: (error: GwenWasmError) => void;
  engine: EngineParts6;
  bridge: WasmBridgeImpl;
}

const entityStores = new WeakMap<object, EngineEntities>();

/** What a waiting add will write: the layout, the values with their defaults, the string pool. */
export interface WaitingRow {
  layout: SchemaLayout<Record<string, unknown>>;
  values: Record<string, unknown>;
  strings: StringPoolManager;
}

/** The entity store of `engine`, or `undefined` for an engine that has none. */
export function entityStoreOf(engine: object): EngineEntities | undefined {
  return entityStores.get(unwrapEngine(engine));
}

/** Ends what owns the entity `id`, which destroys it. `undefined` when nothing owns it. */
export type EntityOwner = (id: EntityId) => boolean | undefined;

/** Give `destroyEntity` on `engine` its owner lookup. */
export function setEntityOwner(engine: object, owner: EntityOwner): void {
  const store = entityStores.get(unwrapEngine(engine));
  if (store !== undefined) store.owner = owner;
}

/**
 * The entities of `engine` when no `entity:spawn` hook added a row on `id`, just returned by
 * `createEntity`. Else `undefined`.
 */
export function rowlessEntities(engine: object, id: EntityId): EngineEntities | undefined {
  return entityStores.get(unwrapEngine(engine))?.rowless(id);
}

/** Run now, or after the queued create and add ops when a chunk loop is open. */
export function afterPendingEntityOps(engine: EngineParts6, run: () => void): void {
  const store = entityStores.get(unwrapEngine(engine));
  if (store === undefined) {
    run();
    return;
  }
  store.afterPendingOps(run);
}

/**
 * Like `engine.isAlive`, but it counts the creates and destroys an open chunk loop holds back.
 * For the actor runtime. The public one, in `pending-component.ts`, refuses a stopped engine.
 */
export function isAliveAfterPendingOps(engine: EngineParts6, id: EntityId): boolean {
  return entityStores.get(unwrapEngine(engine))?.aliveAfterPendingOps(id) ?? engine.isAlive(id);
}

/**
 * Entity ids, component rows, and live queries for one engine.
 * Rows live in the WASM chunk store. `getComponent` returns a snapshot.
 * @internal
 */
export class EngineEntities {
  private readonly rows: EntityComponentRows;
  private readonly queries: EntityQueries;
  /** Chunk queries released on `engine:stop`. */
  private readonly chunkQueries: object[] = [];
  /** Bumps when an entity is created or destroyed. Component queries ignore it. */
  private aliveEpoch = 0;
  /** One past the highest slot index this engine has allocated. */
  private slotSpan = 0;
  /** Open chunk loops on this engine. Structural ops queue while this is above 0. */
  private depth = 0;
  private readonly mirror: EntityIdMirror;
  private readonly deferral: EntityDeferral;
  private readonly loopHooks = {
    enter: (): void => {
      this.enterLoop();
    },
    leave: (): void => {
      this.leaveLoop();
    },
  };
  /** Structural ops queued while a chunk loop is open. */
  private readonly queue = new EntityOpQueue();
  /** What `queue.flush` calls. Built once, so a flush allocates nothing. */
  private readonly applier: EntityOpApplier;
  /** Component rows in the simulated state. Index is the entity slot. */
  private rowCounts = new Uint16Array(0);
  /** True while the outermost loop is applying the queue. */
  private flushing = false;

  /** Set once a layer above owns entities. See {@link setEntityOwner}. */
  owner: EntityOwner | null = null;

  private readonly readStagingPtr = (): number => this.deps.bridge.componentStagingPtr();

  constructor(private readonly deps: EngineEntitiesDeps) {
    this.rows = new EntityComponentRows({
      bridge: deps.bridge,
      staging: () => componentStaging(deps.engine, this.readStagingPtr),
      strings: () => stringPoolFor(deps.engine),
    });
    this.queries = new EntityQueries({
      bridge: deps.bridge,
      typeIdOf: (name) => componentRegistryFor(deps.engine).get(name),
      linearMemory: () => deps.engine.memory.linearMemory(),
      aliveEpoch: () => this.aliveEpoch,
      slotSpan: () => this.slotSpan,
      read: (id, def) => this.getComponent(id, def),
    });
    this.mirror = new EntityIdMirror(deps.maxEntities);
    const deferral = createEntityDeferral({
      ...deps,
      mirror: this.mirror,
      queue: this.queue,
      open: () => this.depth > 0,
      noteSlot: (index) => {
        if (index >= this.slotSpan) this.slotSpan = index + 1;
      },
      bumpAlive: (count) => {
        this.aliveEpoch += count;
      },
      clearRows: (index) => this.clearRows(index),
    });
    this.deferral = deferral;
    this.applier = {
      applyCreate: deferral.applyCreate,
      applyDestroy: deferral.applyDestroy,
      applyAdd: (index, generation, typeId, def, data) => {
        this.putComponent(def, data, index, generation, typeId);
      },
      applyRemove: (index, generation, typeId) => {
        this.applyRemove(index, generation, typeId);
      },
      applyDormant: (index, generation, dormant) => {
        this.applyDormant(index, generation, dormant);
      },
      applyBulkSpawn: deferral.applyBulkSpawn,
    };
    entityStores.set(deps.engine, this);
    bindEntityTrace(deps.bridge, {
      allocated: (index, generation) => this.mirror.noteAllocated(index, generation),
      deallocated: (index, generation) => this.mirror.deallocate(index, generation),
      deferCreate: deferral.reserveCreate,
      deferDestroy: deferral.reserveDestroy,
      deferBulkSpawn: deferral.reserveBulkSpawn,
      deferBulkDestroy: deferral.reserveBulkDestroy,
      bulkDestroyed: (indices, generations, live) =>
        this.afterBulkDestroy(indices, generations, live),
      bulkSpawned: (spawned) => {
        if (deferral.landing || spawned.length === 0) return;
        if (this.deps.hookCounts.entitySpawn === 0) return;
        const generations = new Uint32Array(spawned.length);
        for (let cursor = 0; cursor < spawned.length; cursor += 1) {
          const index = spawned[cursor] ?? 0;
          generations[cursor] = this.deps.bridge.getEntityGeneration(index);
        }
        this.deps.emitBulkSpawn(spawned, generations);
      },
    });
  }

  /** Alive entity ids. `getStats().entityCount` reads this. */
  count(): number {
    return this.deps.bridge.countEntities();
  }

  /**
   * Create a new entity.
   * @returns A fresh {@link EntityId}.
   * @throws {GwenError} code `CORE:ENTITY_LIMIT_REACHED` when the entity capacity is exceeded.
   */
  createEntity(): EntityId {
    this.deps.assertState("createEntity");
    if (this.depth === 0) return this.createNow();
    const reserved = this.deferral.reserveCreate();
    if (reserved === undefined) return this.createNow();
    return createEntityId(reserved.index, reserved.generation);
  }

  /** WASM spawn. Used outside a chunk loop, and when the mirror is already full. */
  private createNow(): EntityId {
    const id = this.deps.bridge._createEntityRaw();
    const index = entityIndex(id);
    if (index >= this.slotSpan) this.slotSpan = index + 1;
    this.aliveEpoch += 1;
    if (this.deps.hookCounts.entitySpawn !== 0) this.deps.emitSpawn(id);
    return id;
  }

  canSpawn(count: number): boolean {
    return count <= this.deps.maxEntities - this.deps.bridge.countEntities();
  }

  /**
   * Destroy an entity and remove all its components.
   *
   * @param id - The entity to destroy
   * @returns `true` if it was alive and is now destroyed
   */
  destroyEntity(id: EntityId): boolean {
    this.deps.assertState("destroyEntity");
    if (this.owner !== null) {
      const ended = this.owner(id);
      if (ended !== undefined) return ended;
    }
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    if (this.depth === 0) return this.destroyNow(id, index, generation);
    const deferred = this.deferral.reserveDestroy(index, generation);
    if (deferred === undefined) return this.destroyNow(id, index, generation);
    return deferred;
  }

  private destroyNow(id: EntityId, index: number, generation: number): boolean {
    if (!this.deps.bridge.deleteEntity(index, generation)) return false;
    this.clearRows(index);
    this.aliveEpoch += 1;
    this.deps.emitDestroy(id);
    return true;
  }

  /**
   * After an immediate bulk destroy, match `destroyNow` then emit `entity:destroy`.
   * Each live slot gets `clearRows`. When at least one slot was live, `aliveEpoch`
   * bumps once. That happens before the first hook, so a handler's live query
   * no longer lists the freed ids. A chunk loop does not call this: each queued destroy
   * emits on its own when the loop closes.
   */
  private afterBulkDestroy(indices: Uint32Array, generations: Uint32Array, live: Uint8Array): void {
    let freed = 0;
    for (let cursor = 0; cursor < indices.length; cursor += 1) {
      if (live[cursor] !== 1) continue;
      this.clearRows(indices[cursor] ?? 0);
      freed += 1;
    }
    if (freed > 0) {
      this.aliveEpoch += 1;
    }
    for (let cursor = 0; cursor < indices.length; cursor += 1) {
      if (live[cursor] !== 1) continue;
      this.deps.emitDestroy(createEntityId(indices[cursor] ?? 0, generations[cursor] ?? 0));
    }
  }

  private enterLoop(): void {
    this.depth += 1;
  }

  /**
   * The outermost loop flushes. Depth stays above 0 for the whole flush so a
   * destroy hook that spawns or destroys queues behind the op that fired it.
   */
  private leaveLoop(): void {
    if (this.depth === 0) return;
    this.depth -= 1;
    if (this.depth > 0) return;
    if (this.queue.structural) {
      this.depth = 1;
      this.flushing = true;
    }
    try {
      this.queue.flush(this.applier);
    } finally {
      this.flushing = false;
      this.queue.clear();
      this.depth = 0;
    }
  }

  private applyRemove(index: number, generation: number, typeId: number): void {
    this.deps.bridge.removeComponent(index, generation, typeId);
  }

  private applyDormant(index: number, generation: number, dormant: boolean): void {
    this.deps.bridge.setEntityDormant(index, generation, dormant);
  }

  private addDeferred<D extends ComponentDefinition<ComponentSchema>>(
    def: D,
    data: Partial<InferComponent<D>>,
    index: number,
    generation: number,
    typeId: number,
  ): void {
    if (!this.mirror.isAlive(index, generation)) {
      this.queue.pushAdd(def, data, index, generation, typeId);
      return;
    }
    const latest = this.queue.latestComponentOp(index, generation, typeId);
    const kind = latest >= 0 ? this.queue.kindAt(latest) : 0;
    if (kind === OP_ADD) {
      this.queue.patchAddData(latest, data);
      return;
    }
    if (kind === 0 && this.deps.bridge.hasComponent(index, generation, typeId)) {
      this.rows.patchPresent(def, data, index, generation, typeId);
      return;
    }
    this.bumpRows(index, 1);
    this.queue.pushAdd(def, data, index, generation, typeId);
  }

  private simulatedHas(index: number, generation: number, typeId: number): boolean {
    if (!this.mirror.isAlive(index, generation)) return false;
    const latest = this.queue.latestComponentOp(index, generation, typeId);
    if (latest >= 0) {
      const kind = this.queue.kindAt(latest);
      if (kind === OP_DESTROY || kind === OP_REMOVE) return false;
      if (kind === OP_ADD) return true;
    }
    return this.deps.bridge.hasComponent(index, generation, typeId);
  }

  /**
   * What the waiting ops make of the `def` row of `id`: `"stored"` when none touches it, what a
   * waiting add will write, or `undefined` when the row is or will be gone.
   */
  rowAfterPendingOps(
    id: EntityId,
    def: ComponentDefinition<ComponentSchema>,
  ): "stored" | WaitingRow | undefined {
    const typeId = componentRegistryFor(this.deps.engine).get(def.name);
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    if (typeId === undefined || !this.mirror.isAlive(index, generation)) return undefined;
    const latest = this.queue.latestComponentOp(index, generation, typeId);
    if (latest < 0) return "stored";
    const add = this.queue.addAt(latest);
    if (add === undefined) return undefined;
    // An add only waits for a row that is not stored, or that a waiting remove drops first.
    const { layout, scratch } = this.rows.stored(add.def);
    this.fillScratch(scratch, add.def, add.data);
    return { layout, values: scratch, strings: stringPoolFor(this.deps.engine) };
  }

  /** See {@link isAliveAfterPendingOps}. */
  aliveAfterPendingOps(id: EntityId): boolean {
    return this.mirror.isAlive(entityIndex(id), entityGeneration(id));
  }

  /** Run `run` now, or behind the ops already queued for this open chunk loop. */
  afterPendingOps(run: () => void): void {
    if (this.depth === 0) {
      run();
      return;
    }
    this.queue.pushCallback(run);
  }

  private bumpRows(index: number, delta: number): void {
    this.ensureRows(index);
    const next = (this.rowCounts[index] ?? 0) + delta;
    this.rowCounts[index] = next > 0 ? next : 0;
  }

  private clearRows(index: number): void {
    if (index < this.rowCounts.length) this.rowCounts[index] = 0;
  }

  private rowCount(index: number): number {
    return this.rowCounts[index] ?? 0;
  }

  private ensureRows(index: number): void {
    if (index < this.rowCounts.length) return;
    let next = this.rowCounts.length || 8;
    while (next <= index) next *= 2;
    const counts = new Uint16Array(next);
    counts.set(this.rowCounts);
    this.rowCounts = counts;
  }

  /**
   * Check whether an entity is currently alive.
   *
   * @param id - The entity to check
   * @returns `true` if alive
   */
  isAlive(id: EntityId): boolean {
    return this.deps.bridge.isAlive(entityIndex(id), entityGeneration(id));
  }

  /**
   * Slot flag used by actor pools. Not a component and not on {@link GwenEngine}.
   * Returns false when `id` is not alive, without changing state.
   */
  setDormant(id: EntityId, dormant: boolean): boolean {
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    if (this.depth === 0) return this.deps.bridge.setEntityDormant(index, generation, dormant);
    if (!this.mirror.isAlive(index, generation) || this.rowCount(index) === 0) return false;
    this.queue.push(OP_DORMANT, index, generation, 0, dormant ? 1 : 0);
    return true;
  }

  /**
   * Attach a component to an entity.
   * Cold add writes defaults, then `data`. An in-place add patches only `data`'s keys.
   * `fresh`: `id` cannot hold the row, so it is written cold with no lookup.
   */
  addComponent<D extends ComponentDefinition<ComponentSchema>>(
    id: EntityId,
    def: D,
    data: Partial<InferComponent<D>>,
    fresh = false,
  ): void {
    this.deps.assertState("addComponent");
    const typeId = componentRegistryFor(this.deps.engine).getOrRegister(def);
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    if (this.depth > 0) {
      this.addDeferred(def, data, index, generation, typeId);
      return;
    }
    if (this.putComponent(def, data, index, generation, typeId, fresh)) this.bumpRows(index, 1);
  }

  /**
   * These entities when no row is counted on `id`. Ask it of an id from `createEntity` only: a bulk
   * spawn counts none. In a chunk loop the add still queues, and its flush looks the row up.
   */
  rowless(id: EntityId): this | undefined {
    return this.rowCount(entityIndex(id)) === 0 ? this : undefined;
  }

  /** Patch the row in place, or write it cold. Returns true for a cold write. */
  private putComponent(
    def: ComponentDefinition<ComponentSchema>,
    data: Partial<Record<string, unknown>>,
    index: number,
    generation: number,
    typeId: number,
    fresh = false,
  ): boolean {
    if (!fresh && this.deps.bridge.hasComponent(index, generation, typeId)) {
      this.rows.patchPresent(def, data, index, generation, typeId);
      return false;
    }
    return this.writeCold(def, data, index, generation, typeId);
  }

  /** First insert of a component row. Returns false when the entity is dead. */
  private writeCold<D extends ComponentDefinition<ComponentSchema>>(
    def: D,
    data: Partial<Record<string, unknown>>,
    index: number,
    generation: number,
    typeId: number,
  ): boolean {
    const stored = this.rows.stored(def);
    const view = componentStaging(this.deps.engine, this.readStagingPtr);
    this.fillScratch(stored.scratch, def, data);
    stored.layout.serialize(stored.scratch, view, stringPoolFor(this.deps.engine));
    return this.deps.bridge.writeComponentStaged(index, generation, typeId);
  }

  /**
   * Retrieve a component from an entity.
   *
   * @returns A snapshot of the row, or `undefined`
   */
  getComponent<D extends ComponentDefinition<ComponentSchema>>(
    id: EntityId,
    def: D,
  ): Readonly<InferComponent<D>> | undefined {
    const typeId = componentRegistryFor(this.deps.engine).get(def.name);
    if (typeId === undefined) return undefined;
    return this.rows.snapshot(id, typeId, def);
  }

  /**
   * Check whether an entity has a specific component.
   * @returns `true` if the component is present
   */
  hasComponent<D extends ComponentDefinition<ComponentSchema>>(id: EntityId, def: D): boolean {
    const typeId = componentRegistryFor(this.deps.engine).get(def.name);
    if (typeId === undefined) return false;
    return this.deps.bridge.hasComponent(entityIndex(id), entityGeneration(id), typeId);
  }

  /**
   * Remove a component from an entity.
   * @returns `true` if the component existed and was removed
   */
  removeComponent<D extends ComponentDefinition<ComponentSchema>>(id: EntityId, def: D): boolean {
    this.deps.assertState("removeComponent");
    const typeId = componentRegistryFor(this.deps.engine).get(def.name);
    if (typeId === undefined) return false;
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    if (this.depth > 0) {
      if (!this.simulatedHas(index, generation, typeId)) return false;
      this.bumpRows(index, -1);
      this.queue.push(OP_REMOVE, index, generation, typeId, 0);
      return true;
    }
    const removed = this.deps.bridge.removeComponent(index, generation, typeId);
    if (removed) {
      this.bumpRows(index, -1);
    }
    return removed;
  }

  /**
   * Create a live query that reflects the current ECS state on each iteration.
   *
   * A component query reads awake rows from `query_chunks`. Dormant rows are
   * absent from that list. An empty component list is not a wasm query and
   * still lists every alive slot this engine created, including dormant rows.
   * Iteration of that empty list skips dormant ids.
   *
   * The id array object stays across a dormancy toggle. The toggle bumps
   * `storage_generation`, and the same array is refilled from the awake rows.
   */
  createQuery<const C extends readonly ComponentDef[]>(
    components: C,
    precomputedKey?: string,
  ): Query<C> {
    const query = createChunkQuery(
      this.deps.engine,
      this.deps.bridge,
      components,
      () => this.createLiveQuery(components, precomputedKey),
      this.loopHooks,
    );
    this.chunkQueries.push(query);
    return query;
  }

  createLiveQuery<const C extends readonly ComponentDef[]>(
    components: C,
    precomputedKey?: string,
  ): LiveQuery<EntityAccessor<C>> {
    return this.queries.createLiveQuery(components, precomputedKey);
  }

  /** Ids that match every component. See {@link EntityQueries.resolveIds}. */
  resolveIds(components: readonly ComponentDef[], precomputedKey?: string): readonly EntityId[] {
    return this.queries.resolveIds(components, precomputedKey);
  }

  /** Key comparisons made by the queued-op scans. @internal */
  readStructuralCompares(): number {
    return this.queue.compares;
  }

  /** Open chunk loops. @internal */
  readLoopDepth(): number {
    return this.depth;
  }

  /** True while the outermost loop applies its queue and runs the deferred callbacks. @internal */
  readFlushing(): boolean {
    return this.flushing;
  }

  /** Drop every component-query handle. Called from `engine:stop` while WASM is alive. */
  releaseQueries(): void {
    if (!this.flushing) {
      this.depth = 0;
      this.queue.clear();
    }
    for (const query of this.chunkQueries) releaseChunkQuery(query);
    this.chunkQueries.length = 0;
    this.queries.releaseQueries();
  }

  private fillScratch<D extends ComponentDefinition<ComponentSchema>>(
    scratch: Record<string, unknown>,
    def: D,
    data: Partial<Record<string, unknown>>,
  ): void {
    const defaults = def.defaults ?? {};
    for (const key of Object.keys(def.schema)) {
      const provided = data[key];
      if (Object.prototype.hasOwnProperty.call(data, key) && provided !== undefined) {
        scratch[key] = provided;
      } else {
        scratch[key] = hasKey(defaults, key) ? defaults[key] : undefined;
      }
    }
  }
}
