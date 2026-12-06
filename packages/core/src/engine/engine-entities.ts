import {
  computeSchemaLayout,
  type ComponentDefinition,
  type ComponentSchema,
  type InferComponent,
  type SchemaLayout,
} from "../schema.js";
import { createEntityId, entityGeneration, entityIndex, type EntityId } from "../types/entity.js";
import type { ComponentDef, EntityAccessor, LiveQuery } from "../system/runtime/define-system.js";
import { createChunkQuery, releaseChunkQuery, type Query } from "./chunk-query.js";
import { EntityIdMirror } from "./entity-id-mirror.js";
import { bindEntityTrace } from "./entity-trace.js";
import { CoreErrorCodes, GwenWasmError } from "./engine-errors.js";
import type { GwenEngine } from "./engine-types.js";
import { componentRegistryFor } from "./engine-component-registry.js";
import { componentStaging } from "./chunk-lanes.js";
import type { WasmBridgeImpl } from "./wasm-bridge.js";
import { stringPoolFor } from "../utils/string-pool.js";
import { unwrapEngine } from "./engine-local.js";
import { uncheckedAt } from "../internal/unchecked.js";

/** ES2021 global. The core `lib` is ES2020, so its type is declared here. */
declare const AggregateError: new (errors: readonly unknown[], message: string) => Error;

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
  engine: GwenEngine;
  bridge: WasmBridgeImpl;
}

interface StoredLayout {
  layout: SchemaLayout<Record<string, unknown>>;
  scratch: Record<string, unknown>;
}

interface IdCache {
  ids: EntityId[];
  membership: number;
}

/** One wasm query and the id array refilled when storage generation changes. */
interface MemberCache {
  ids: EntityId[];
  generation: number;
  query: number;
}

const OP_CREATE = 1;
const OP_DESTROY = 2;
const OP_ADD = 3;
const OP_REMOVE = 4;
const OP_DORMANT = 5;
const OP_BULK_SPAWN = 6;
const OP_CALLBACK = 7;
const NO_OP = 0xffffffff;

const entityStores = new WeakMap<object, EngineEntities>();

/** Run now, or after the queued create and add ops when a chunk loop is open. */
export function afterPendingEntityOps(engine: GwenEngine, run: () => void): void {
  const store = entityStores.get(unwrapEngine(engine));
  if (store === undefined) {
    run();
    return;
  }
  store.afterPendingOps(run);
}

/** Copy the own enumerable fields of a component partial. */
function copyOwnFields(data: object): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const key in data) {
    if (!Object.prototype.hasOwnProperty.call(data, key)) continue;
    copy[key] = Reflect.get(data, key);
  }
  return copy;
}

function readResolvedEntityId(results: readonly EntityId[], index: number): EntityId {
  return uncheckedAt(results, index);
}

function freezeSnapshot<T>(value: T): Readonly<T> {
  if (__GWEN_DEV__) {
    freezeValue(value);
  }
  return value;
}

function freezeValue(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  if (Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const key of Object.keys(value)) freezeValue(Reflect.get(value, key));
}

/**
 * Entity ids, component rows, and live queries for one engine.
 * Rows live in the WASM chunk store. `getComponent` returns a snapshot.
 * @internal
 */
export class EngineEntities {
  private readonly layouts = new Map<string, StoredLayout>();
  private readonly idLists = new Map<string, IdCache>();
  /** Component queries. Empty type lists stay in `idLists`. */
  private readonly memberLists = new Map<string, MemberCache>();
  /** Chunk queries released on `engine:stop`. */
  private readonly chunkQueries: object[] = [];
  /** Bumps on a cold add, a remove, or a destroy. Dormancy does not bump it. */
  private membership = 0;
  /** Bumps when an entity is created or destroyed. Component queries ignore it. */
  private aliveEpoch = 0;
  /** One past the highest slot index this engine has allocated. */
  private slotSpan = 0;
  /** Open chunk loops on this engine. Structural ops queue while this is above 0. */
  private depth = 0;
  private readonly mirror: EntityIdMirror;
  private readonly loopHooks = {
    enter: (): void => {
      this.enterLoop();
    },
    leave: (): void => {
      this.leaveLoop();
    },
  };
  private opCapacity = 0;
  private opCount = 0;
  private opKinds = new Uint8Array(0);
  private opIndexes = new Uint32Array(0);
  private opGenerations = new Uint32Array(0);
  private opTypes = new Uint32Array(0);
  private opFlags = new Uint8Array(0);
  /** Previous queued op for the same entity slot. `NO_OP` ends the list. */
  private opPrev = new Uint32Array(0);
  /** Last queued op for an entity slot. `NO_OP` means the list is empty. */
  private slotHead = new Uint32Array(0);
  private addDefs: (ComponentDefinition<ComponentSchema> | null)[] = [];
  private addData: (Record<string, unknown> | null)[] = [];
  private bulkPositions: (Float32Array | null)[] = [];
  private bulkRotations: (Float32Array | null)[] = [];
  private bulkIndices: (Uint32Array | null)[] = [];
  private bulkGenerations: (Uint32Array | null)[] = [];
  /** Callback queued behind create and add. Cleared on flush so it cannot run twice. */
  private opRuns: ((() => void) | undefined)[] = [];
  /** Component rows in the simulated state. Index is the entity slot. */
  private rowCounts = new Uint16Array(0);
  /** Key comparisons while walking one entity's queued ops. Read by the test seam. */
  private structuralCompares = 0;
  /** Above 0 while apply calls WASM, so those calls are not queued again. */
  private wasmDirect = 0;
  /** True while the outermost loop is applying the queue. */
  private flushing = false;
  /** Queued ops other than a dormancy toggle. Zero keeps the tiny flush. */
  private nonDormant = 0;

  private readonly readStagingPtr = (): number => this.deps.bridge.componentStagingPtr();
  private readonly hookCounts: { entitySpawn: number };

  constructor(private readonly deps: EngineEntitiesDeps) {
    this.hookCounts = deps.hookCounts;
    this.mirror = new EntityIdMirror(deps.maxEntities);
    entityStores.set(deps.engine, this);
    bindEntityTrace(deps.bridge, {
      allocated: (index, generation) => {
        this.mirror.noteAllocated(index, generation);
      },
      deallocated: (index, generation) => {
        this.mirror.noteDeallocated(index, generation);
      },
      deferCreate: () => this.reserveCreate(),
      deferDestroy: (index, generation) => this.reserveDestroy(index, generation),
      deferBulkSpawn: (positions, rotations) => this.reserveBulkSpawn(positions, rotations),
      deferBulkDestroy: (indices) => this.reserveBulkDestroy(indices),
      bulkDestroyed: (indices, generations, live) =>
        this.afterBulkDestroy(indices, generations, live),
      bulkSpawned: (spawned) => {
        if (this.wasmDirect > 0 || spawned.length === 0) return;
        if (this.hookCounts.entitySpawn === 0) return;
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
    const reserved = this.reserveCreate();
    if (reserved === undefined) return this.createNow();
    return createEntityId(reserved.index, reserved.generation);
  }

  /** WASM spawn. Used outside a chunk loop, and when the mirror is already full. */
  private createNow(): EntityId {
    const id = this.deps.bridge._createEntityRaw();
    const index = entityIndex(id);
    if (index >= this.slotSpan) this.slotSpan = index + 1;
    this.aliveEpoch += 1;
    if (this.hookCounts.entitySpawn !== 0) this.deps.emitSpawn(id);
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
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    if (this.depth === 0) return this.destroyNow(id, index, generation);
    const deferred = this.reserveDestroy(index, generation);
    if (deferred === undefined) return this.destroyNow(id, index, generation);
    return deferred;
  }

  private destroyNow(id: EntityId, index: number, generation: number): boolean {
    if (!this.deps.bridge.deleteEntity(index, generation)) return false;
    this.clearRows(index);
    this.membership += 1;
    this.aliveEpoch += 1;
    this.deps.emitDestroy(id);
    return true;
  }

  /**
   * After an immediate bulk destroy, match `destroyNow` then emit `entity:destroy`.
   * Each live slot gets `clearRows`. When at least one slot was live, `membership` and
   * `aliveEpoch` bump once. That happens before the first hook, so a handler's live query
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
      this.membership += 1;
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
    if (this.nonDormant === 0) {
      try {
        this.flushDormant();
      } finally {
        this.opCount = 0;
        this.depth = 0;
      }
      return;
    }
    this.depth = 1;
    this.flushing = true;
    try {
      this.flush();
    } finally {
      this.flushing = false;
      this.clearOps();
      this.depth = 0;
    }
  }

  /**
   * A destroy hook or a deferred callback that throws does not stop the flush.
   * One failure is rethrown as is, several as one `AggregateError`.
   */
  private flush(): void {
    let failures: unknown[] | undefined;
    let cursor = 0;
    while (cursor < this.opCount) {
      const kind = this.opKinds[cursor] ?? 0;
      const index = this.opIndexes[cursor] ?? 0;
      const generation = this.opGenerations[cursor] ?? 0;
      const typeId = this.opTypes[cursor] ?? 0;
      const flag = this.opFlags[cursor] ?? 0;
      const slot = cursor;
      cursor += 1;
      if (kind === OP_CREATE) this.applyCreate(index, generation);
      else if (kind === OP_DESTROY) {
        const error = this.applyDestroy(index, generation);
        if (error !== undefined) (failures ??= []).push(error);
      } else if (kind === OP_ADD) this.applyAdd(slot, index, generation, typeId);
      else if (kind === OP_REMOVE) this.applyRemove(index, generation, typeId);
      else if (kind === OP_DORMANT) this.applyDormant(index, generation, flag === 1);
      else if (kind === OP_BULK_SPAWN) this.applyBulkSpawn(slot);
      else if (kind === OP_CALLBACK) {
        try {
          this.applyCallback(slot);
        } catch (error) {
          (failures ??= []).push(error);
        }
      }
    }
    if (failures === undefined) return;
    if (failures.length === 1) throw failures[0];
    throw new AggregateError(failures, "Several deferred ops failed");
  }

  /** A dormancy-only queue stays off the general decoder so the steady state allocates nothing. */
  private flushDormant(): void {
    const count = this.opCount;
    const indexes = this.opIndexes;
    const generations = this.opGenerations;
    const flags = this.opFlags;
    const bridge = this.deps.bridge;
    for (let cursor = 0; cursor < count; cursor += 1) {
      bridge.setEntityDormant(
        indexes[cursor] ?? 0,
        generations[cursor] ?? 0,
        (flags[cursor] ?? 0) === 1,
      );
    }
  }

  private applyCreate(index: number, generation: number): void {
    const created = this.callWasm(() => this.deps.bridge.createEntity());
    if (created.index !== index || created.generation !== generation) this.faultCreate();
    if (created.index >= this.slotSpan) this.slotSpan = created.index + 1;
    this.aliveEpoch += 1;
    if (this.hookCounts.entitySpawn !== 0) {
      this.deps.emitSpawn(createEntityId(index, generation));
    }
  }

  private applyDestroy(index: number, generation: number): unknown {
    const deleted = this.callWasm(() => this.deps.bridge.deleteEntity(index, generation));
    if (!deleted) this.faultCreate();
    this.membership += 1;
    this.aliveEpoch += 1;
    return this.deps.emitDestroy(createEntityId(index, generation));
  }

  private applyAdd(slot: number, index: number, generation: number, typeId: number): void {
    const def = this.addDefs[slot];
    const data = this.addData[slot];
    if (def === undefined || def === null || data === undefined || data === null) return;
    if (this.deps.bridge.hasComponent(index, generation, typeId)) {
      const stored = this.storedLayout(def);
      const view = componentStaging(this.deps.engine, this.readStagingPtr);
      this.deps.bridge.readComponentStaged(index, generation, typeId);
      stored.layout.patch(view, data, stringPoolFor(this.deps.engine));
      this.deps.bridge.writeComponentStaged(index, generation, typeId);
      return;
    }
    if (this.writeCold(def, data, index, generation, typeId)) this.membership += 1;
  }

  private applyRemove(index: number, generation: number, typeId: number): void {
    if (this.deps.bridge.removeComponent(index, generation, typeId)) this.membership += 1;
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
      this.queueAdd(def, data, index, generation, typeId);
      return;
    }
    const latest = this.latestComponentOp(index, generation, typeId);
    const kind = latest >= 0 ? (this.opKinds[latest] ?? 0) : 0;
    if (kind === OP_ADD) {
      this.patchAdd(latest, data);
      return;
    }
    if (kind === 0 && this.deps.bridge.hasComponent(index, generation, typeId)) {
      this.writePresent(def, data, index, generation, typeId);
      return;
    }
    this.bumpRows(index, 1);
    this.queueAdd(def, data, index, generation, typeId);
  }

  private queueAdd(
    def: ComponentDefinition<ComponentSchema>,
    data: object,
    index: number,
    generation: number,
    typeId: number,
  ): void {
    const slot = this.pushOp(OP_ADD, index, generation, typeId, 0);
    this.addDefs[slot] = def;
    this.addData[slot] = copyOwnFields(data);
  }

  private patchAdd(slot: number, data: object): void {
    const target = this.addData[slot];
    const from = copyOwnFields(data);
    if (target === null || target === undefined) {
      this.addData[slot] = from;
      return;
    }
    for (const key of Object.keys(from)) target[key] = from[key];
  }

  /** Newest queued add, remove, or destroy for this slot and component. `-1` when none. */
  private latestComponentOp(index: number, generation: number, typeId: number): number {
    let slot = this.headOf(index);
    while (slot !== NO_OP) {
      this.structuralCompares += 1;
      if ((this.opGenerations[slot] ?? 0) === generation) {
        const kind = this.opKinds[slot] ?? 0;
        if (kind === OP_DESTROY) return slot;
        if ((kind === OP_ADD || kind === OP_REMOVE) && (this.opTypes[slot] ?? 0) === typeId) {
          return slot;
        }
      }
      slot = this.opPrev[slot] ?? NO_OP;
    }
    return -1;
  }

  private simulatedHas(index: number, generation: number, typeId: number): boolean {
    if (!this.mirror.isAlive(index, generation)) return false;
    const latest = this.latestComponentOp(index, generation, typeId);
    if (latest >= 0) {
      const kind = this.opKinds[latest] ?? 0;
      if (kind === OP_DESTROY || kind === OP_REMOVE) return false;
      if (kind === OP_ADD) return true;
    }
    return this.deps.bridge.hasComponent(index, generation, typeId);
  }

  private deferring(): boolean {
    return this.depth > 0 && this.wasmDirect === 0;
  }

  private reserveCreate(): { index: number; generation: number } | undefined {
    if (!this.deferring()) return undefined;
    const reserved = this.mirror.tryAllocate();
    if (reserved === null) {
      throw new GwenWasmError(
        CoreErrorCodes.ENTITY_LIMIT_REACHED,
        `Entity limit reached: ${this.deps.maxEntities}`,
        "create_entity",
        undefined,
      );
    }
    if (reserved.index >= this.slotSpan) this.slotSpan = reserved.index + 1;
    this.pushOp(OP_CREATE, reserved.index, reserved.generation, 0, 0);
    return reserved;
  }

  private reserveDestroy(index: number, generation: number): boolean | undefined {
    if (!this.deferring()) return undefined;
    if (!this.mirror.deallocate(index, generation)) return false;
    this.clearRows(index);
    this.pushOp(OP_DESTROY, index, generation, 0, 0);
    return true;
  }

  private reserveBulkSpawn(
    positions: Float32Array,
    rotations: Float32Array,
  ): Uint32Array | undefined {
    if (!this.deferring()) return undefined;
    if (positions.length % 2 !== 0) return undefined;
    const count = positions.length / 2;
    if (rotations.length !== count) return undefined;
    if (count === 0) return new Uint32Array(0);
    const reservedIndices = new Uint32Array(count);
    const reservedGenerations = new Uint32Array(count);
    for (let cursor = 0; cursor < count; cursor += 1) {
      const reserved = this.mirror.tryAllocate();
      if (reserved === null) {
        for (let undo = 0; undo < cursor; undo += 1) {
          this.mirror.deallocate(reservedIndices[undo] ?? 0, reservedGenerations[undo] ?? 0);
        }
        throw new GwenWasmError(
          CoreErrorCodes.ENTITY_LIMIT_REACHED,
          `Entity limit reached: ${this.deps.maxEntities}`,
          "bulk_spawn_with_transforms",
          undefined,
        );
      }
      reservedIndices[cursor] = reserved.index;
      reservedGenerations[cursor] = reserved.generation;
      if (reserved.index >= this.slotSpan) this.slotSpan = reserved.index + 1;
    }
    const slot = this.pushOp(OP_BULK_SPAWN, 0, 0, 0, 0, false);
    this.bulkPositions[slot] = new Float32Array(positions);
    this.bulkRotations[slot] = new Float32Array(rotations);
    this.bulkIndices[slot] = new Uint32Array(reservedIndices);
    this.bulkGenerations[slot] = reservedGenerations;
    return new Uint32Array(reservedIndices);
  }

  private reserveBulkDestroy(indices: Uint32Array): true | undefined {
    if (!this.deferring()) return undefined;
    for (let cursor = 0; cursor < indices.length; cursor += 1) {
      const index = indices[cursor] ?? 0;
      const generation = this.mirror.generationOf(index);
      if (generation === null) continue;
      this.reserveDestroy(index, generation);
    }
    return true;
  }

  private applyBulkSpawn(slot: number): void {
    const positions = this.bulkPositions[slot];
    const rotations = this.bulkRotations[slot];
    const reserved = this.bulkIndices[slot];
    const generations = this.bulkGenerations[slot];
    if (
      positions === undefined ||
      positions === null ||
      rotations === undefined ||
      rotations === null ||
      reserved === undefined ||
      reserved === null ||
      generations === undefined ||
      generations === null
    ) {
      this.faultCreate();
    }
    const spawned = this.callWasm(() =>
      this.deps.bridge.bulkSpawnWithTransforms(positions, rotations),
    );
    if (spawned.length !== reserved.length) this.faultCreate();
    for (let cursor = 0; cursor < reserved.length; cursor += 1) {
      const index = spawned[cursor] ?? 0;
      if (index !== (reserved[cursor] ?? 0)) this.faultCreate();
      const generation = this.deps.bridge.getEntityGeneration(index);
      if (generation !== (generations[cursor] ?? 0)) this.faultCreate();
      if (index >= this.slotSpan) this.slotSpan = index + 1;
    }
    this.aliveEpoch += spawned.length;
    if (this.hookCounts.entitySpawn !== 0) this.deps.emitBulkSpawn(spawned, generations);
  }

  /** Run `run` now, or behind the ops already queued for this open chunk loop. */
  afterPendingOps(run: () => void): void {
    if (this.depth === 0) {
      run();
      return;
    }
    const slot = this.pushOp(OP_CALLBACK, 0, 0, 0, 0, false);
    this.opRuns[slot] = run;
  }

  private applyCallback(slot: number): void {
    const run = this.opRuns[slot];
    this.opRuns[slot] = undefined;
    if (run !== undefined) run();
  }

  private callWasm<T>(run: () => T): T {
    this.wasmDirect += 1;
    try {
      return run();
    } finally {
      this.wasmDirect -= 1;
    }
  }

  private faultCreate(): never {
    const error = new GwenWasmError(
      CoreErrorCodes.STORAGE_INCONSISTENT,
      "Storage inconsistent: site defer-create",
      "create_entity",
      undefined,
    );
    this.deps.reportInconsistent(error);
    throw error;
  }

  private headOf(index: number): number {
    if (index < 0 || index >= this.slotHead.length) return NO_OP;
    return this.slotHead[index] ?? NO_OP;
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
    if (index >= this.rowCounts.length) return 0;
    return this.rowCounts[index] ?? 0;
  }

  private ensureRows(index: number): void {
    if (index < this.rowCounts.length) return;
    let next = this.rowCounts.length === 0 ? 8 : this.rowCounts.length;
    while (next <= index) next *= 2;
    const counts = new Uint16Array(next);
    counts.set(this.rowCounts);
    this.rowCounts = counts;
  }

  private pushOp(
    kind: number,
    index: number,
    generation: number,
    typeId: number,
    flag: number,
    link = true,
  ): number {
    const slot = this.opCount;
    this.ensureOps(slot + 1);
    this.opKinds[slot] = kind;
    this.opIndexes[slot] = index;
    this.opGenerations[slot] = generation;
    this.opTypes[slot] = typeId;
    this.opFlags[slot] = flag;
    if (link && kind !== OP_DORMANT) {
      this.ensureHeads(index);
      this.opPrev[slot] = this.slotHead[index] ?? NO_OP;
      this.slotHead[index] = slot;
    } else {
      this.opPrev[slot] = NO_OP;
    }
    if (kind !== OP_DORMANT) this.nonDormant += 1;
    this.opCount = slot + 1;
    return slot;
  }

  private ensureHeads(index: number): void {
    if (index < this.slotHead.length) return;
    let next = this.slotHead.length === 0 ? 8 : this.slotHead.length;
    while (next <= index) next *= 2;
    const heads = new Uint32Array(next);
    heads.fill(NO_OP);
    if (this.slotHead.length > 0) heads.set(this.slotHead);
    this.slotHead = heads;
  }

  private ensureOps(needed: number): void {
    if (needed <= this.opCapacity) return;
    let next = this.opCapacity === 0 ? 8 : this.opCapacity;
    while (next < needed) next *= 2;
    const kinds = new Uint8Array(next);
    const indexes = new Uint32Array(next);
    const generations = new Uint32Array(next);
    const types = new Uint32Array(next);
    const flags = new Uint8Array(next);
    const prev = new Uint32Array(next);
    prev.fill(NO_OP);
    if (this.opCapacity > 0) {
      kinds.set(this.opKinds);
      indexes.set(this.opIndexes);
      generations.set(this.opGenerations);
      types.set(this.opTypes);
      flags.set(this.opFlags);
      prev.set(this.opPrev);
    }
    const defs: (ComponentDefinition<ComponentSchema> | null)[] = [];
    const data: (Record<string, unknown> | null)[] = [];
    const positions: (Float32Array | null)[] = [];
    const rotations: (Float32Array | null)[] = [];
    const bulkIndices: (Uint32Array | null)[] = [];
    const bulkGenerations: (Uint32Array | null)[] = [];
    const runs: ((() => void) | undefined)[] = [];
    defs.length = next;
    data.length = next;
    positions.length = next;
    rotations.length = next;
    bulkIndices.length = next;
    bulkGenerations.length = next;
    runs.length = next;
    for (let slot = 0; slot < this.opCount; slot += 1) {
      defs[slot] = this.addDefs[slot] ?? null;
      data[slot] = this.addData[slot] ?? null;
      positions[slot] = this.bulkPositions[slot] ?? null;
      rotations[slot] = this.bulkRotations[slot] ?? null;
      bulkIndices[slot] = this.bulkIndices[slot] ?? null;
      bulkGenerations[slot] = this.bulkGenerations[slot] ?? null;
      runs[slot] = this.opRuns[slot];
    }
    this.opKinds = kinds;
    this.opIndexes = indexes;
    this.opGenerations = generations;
    this.opTypes = types;
    this.opFlags = flags;
    this.opPrev = prev;
    this.addDefs = defs;
    this.addData = data;
    this.bulkPositions = positions;
    this.bulkRotations = rotations;
    this.bulkIndices = bulkIndices;
    this.bulkGenerations = bulkGenerations;
    this.opRuns = runs;
    this.opCapacity = next;
  }

  private clearOps(): void {
    const count = this.opCount;
    const kinds = this.opKinds;
    for (let slot = 0; slot < count; slot += 1) {
      const index = this.opIndexes[slot] ?? 0;
      if (index < this.slotHead.length) this.slotHead[index] = NO_OP;
      const kind = kinds[slot];
      if (kind === OP_ADD) {
        this.addDefs[slot] = null;
        this.addData[slot] = null;
      } else if (kind === OP_BULK_SPAWN) {
        this.bulkPositions[slot] = null;
        this.bulkRotations[slot] = null;
        this.bulkIndices[slot] = null;
        this.bulkGenerations[slot] = null;
      } else if (kind === OP_CALLBACK) {
        this.opRuns[slot] = undefined;
      }
    }
    this.opCount = 0;
    this.nonDormant = 0;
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
    this.pushOp(OP_DORMANT, index, generation, 0, dormant ? 1 : 0);
    return true;
  }

  /**
   * Attach a component to an entity.
   * Cold add writes defaults, then `data`. An in-place add patches only `data`'s keys.
   */
  addComponent<D extends ComponentDefinition<ComponentSchema>>(
    id: EntityId,
    def: D,
    data: Partial<InferComponent<D>>,
  ): void {
    this.deps.assertState("addComponent");
    const typeId = componentRegistryFor(this.deps.engine).getOrRegister(def);
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    if (this.depth > 0) {
      this.addDeferred(def, data, index, generation, typeId);
      return;
    }
    if (this.deps.bridge.hasComponent(index, generation, typeId)) {
      this.writePresent(def, data, index, generation, typeId);
      return;
    }
    if (this.writeCold(def, data, index, generation, typeId)) {
      this.membership += 1;
      this.bumpRows(index, 1);
    }
  }

  /** In-place lane write. Kept small so the call allocates nothing. */
  private writePresent<D extends ComponentDefinition<ComponentSchema>>(
    def: D,
    data: Partial<InferComponent<D>>,
    index: number,
    generation: number,
    typeId: number,
  ): void {
    const stored = this.storedLayout(def);
    const view = componentStaging(this.deps.engine, this.readStagingPtr);
    this.deps.bridge.readComponentStaged(index, generation, typeId);
    stored.layout.patch(view, data, stringPoolFor(this.deps.engine));
    this.deps.bridge.writeComponentStaged(index, generation, typeId);
  }

  /** First insert of a component row. Returns false when the entity is dead. */
  private writeCold<D extends ComponentDefinition<ComponentSchema>>(
    def: D,
    data: object,
    index: number,
    generation: number,
    typeId: number,
  ): boolean {
    const stored = this.storedLayout(def);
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
    if (!this.deps.bridge.readComponentStaged(entityIndex(id), entityGeneration(id), typeId)) {
      return undefined;
    }
    const stored = this.storedLayout(def);
    const view = componentStaging(this.deps.engine, this.readStagingPtr);
    const value = stored.layout.deserialize(view, stringPoolFor(this.deps.engine));
    return freezeSnapshot(value) as Readonly<InferComponent<D>>; // boundary: the layout is stored by component name as a record, so deserialize returns Record<string, unknown> where the schema of def gives the field types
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
      this.pushOp(OP_REMOVE, index, generation, typeId, 0);
      return true;
    }
    const removed = this.deps.bridge.removeComponent(index, generation, typeId);
    if (removed) {
      this.membership += 1;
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
    const resolveIds = (): readonly EntityId[] => this.resolveIds(components, precomputedKey);
    const bridge = this.deps.bridge;
    const skipDormant = components.length === 0;
    const readComponent = <D extends C[number]>(id: EntityId, def: D): InferComponent<D> => {
      return this.getComponent(id, def) as InferComponent<D>; // boundary: an entity this query returned holds every queried component, so getComponent finds it and undefined cannot occur
    };
    return {
      [Symbol.iterator](): Iterator<EntityAccessor<C>, undefined> {
        const results = resolveIds();
        let i = 0;
        return {
          next(): IteratorResult<EntityAccessor<C>, undefined> {
            while (i < results.length) {
              const id = readResolvedEntityId(results, i);
              i += 1;
              if (skipDormant && bridge.isEntityDormant(entityIndex(id), entityGeneration(id))) {
                continue;
              }
              return {
                done: false,
                value: {
                  id,
                  get<D extends C[number]>(def: D): InferComponent<D> {
                    return readComponent(id, def);
                  },
                },
              };
            }
            return { done: true, value: undefined };
          },
        };
      },
    };
  }

  /**
   * Ids that match every component.
   *
   * A component query is one `register_query` handle. `resolveIds` refills
   * the same array when `storage_generation` changes, and returns that array
   * when the generation is unchanged. A dormancy toggle bumps the generation
   * and refills the awake rows, so the array object stays. An in-place write
   * does not bump it. `releaseQueries` drops the handle on engine stop.
   *
   * An empty list cannot be registered (`register_query` rejects it). That
   * path still lists alive slots this engine created, including dormant rows.
   */
  resolveIds(components: readonly ComponentDef[], precomputedKey?: string): readonly EntityId[] {
    const key = precomputedKey ?? components.map((def) => def.name).join("|");
    if (components.length === 0) {
      const epoch = this.aliveEpoch;
      const cached = this.idLists.get(key);
      if (cached !== undefined && cached.membership === epoch) return cached.ids;
      const fresh = this.readAliveIds();
      this.idLists.set(key, { ids: fresh, membership: epoch });
      return fresh;
    }
    const generation = this.deps.bridge.storageGeneration();
    const cached = this.memberLists.get(key);
    if (cached !== undefined && cached.generation === generation) return cached.ids;
    if (cached === undefined) {
      const query = this.memberQuery(components);
      if (query === null) return [];
      const ids: EntityId[] = [];
      this.fillChunkIds(query, ids);
      this.memberLists.set(key, { ids, generation, query });
      return ids;
    }
    this.fillChunkIds(cached.query, cached.ids);
    cached.generation = generation;
    return cached.ids;
  }

  /** Key comparisons made by the queued-op scans. @internal */
  readStructuralCompares(): number {
    return this.structuralCompares;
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
      this.clearOps();
    }
    for (const query of this.chunkQueries) releaseChunkQuery(query);
    this.chunkQueries.length = 0;
    if (!this.deps.bridge.isActive()) {
      this.memberLists.clear();
      return;
    }
    for (const entry of this.memberLists.values()) {
      this.deps.bridge.releaseQuery(entry.query);
    }
    this.memberLists.clear();
  }

  /** `null` when a component type is not registered yet. */
  private memberQuery(components: readonly ComponentDef[]): number | null {
    const registry = componentRegistryFor(this.deps.engine);
    const typeIds: number[] = [];
    for (let index = 0; index < components.length; index += 1) {
      const def = components[index];
      if (def === undefined) continue;
      const typeId = registry.get(def.name);
      if (typeId === undefined) return null;
      typeIds.push(typeId);
    }
    if (typeIds.length === 0) return null;
    return this.deps.bridge.registerQuery(new Uint32Array(typeIds));
  }

  /**
   * Awake `(index, generation)` pairs from the query table.
   * A row that already holds that pair keeps its bigint.
   */
  private fillChunkIds(query: number, into: EntityId[]): void {
    const ptr = this.deps.bridge.queryChunks(query);
    const memory = this.deps.engine.memory.linearMemory();
    if (memory === null || ptr <= 0) {
      into.length = 0;
      return;
    }
    const buffer = memory.buffer;
    const header = new Uint32Array(buffer, ptr, 4);
    const chunkCount = header[0] ?? 0;
    const stride = header[2] ?? 0;
    if (chunkCount === 0 || stride < 4) {
      into.length = 0;
      return;
    }
    const words = 4 + chunkCount * stride;
    const table = new Uint32Array(buffer, ptr, words);
    let write = 0;
    for (let chunk = 0; chunk < chunkCount; chunk += 1) {
      const base = 4 + chunk * stride;
      const count = table[base + 1] ?? 0;
      const indexPtr = table[base + 2] ?? 0;
      const generationPtr = table[base + 3] ?? 0;
      if (count === 0 || indexPtr <= 0 || generationPtr <= 0) continue;
      const indexes = new Uint32Array(buffer, indexPtr, count);
      const generations = new Uint32Array(buffer, generationPtr, count);
      for (let row = 0; row < count; row += 1) {
        const index = indexes[row] ?? 0;
        const generation = generations[row] ?? 0;
        const kept = into[write];
        if (
          kept !== undefined &&
          entityIndex(kept) === index &&
          entityGeneration(kept) === generation
        ) {
          write += 1;
          continue;
        }
        into[write] = createEntityId(index, generation);
        write += 1;
      }
    }
    into.length = write;
  }

  /** Alive entity ids, including dormant rows. An empty type list is not a WASM query. */
  private readAliveIds(): EntityId[] {
    const bridge = this.deps.bridge;
    const ids: EntityId[] = [];
    for (let index = 0; index < this.slotSpan; index += 1) {
      const generation = bridge.getEntityGeneration(index);
      if (!bridge.isAlive(index, generation)) continue;
      ids.push(createEntityId(index, generation));
    }
    return ids;
  }

  private storedLayout<D extends ComponentDefinition<ComponentSchema>>(def: D): StoredLayout {
    const existing = this.layouts.get(def.name);
    if (existing !== undefined) return existing;
    const layout = computeSchemaLayout(def.schema) as SchemaLayout<Record<string, unknown>>; // boundary: the layouts map holds every component schema under one value type, so the field types of this schema are widened to Record<string, unknown>
    const scratch: Record<string, unknown> = {};
    const stored = { layout, scratch };
    this.layouts.set(def.name, stored);
    return stored;
  }

  private fillScratch<D extends ComponentDefinition<ComponentSchema>>(
    scratch: Record<string, unknown>,
    def: D,
    data: object,
  ): void {
    const defaults = def.defaults ?? {};
    for (const key of Object.keys(def.schema)) {
      const provided = Reflect.get(data, key);
      if (Object.prototype.hasOwnProperty.call(data, key) && provided !== undefined) {
        scratch[key] = provided;
      } else {
        scratch[key] = Reflect.get(defaults, key);
      }
    }
  }
}
