import { createEntityId, type EntityId } from "../types/entity.js";
import type { WasmBridgeImpl } from "../bridge/wasm-bridge.js";
import { CoreErrorCodes, GwenWasmError } from "./engine-errors.js";
import type { EntityIdMirror } from "./entity-id-mirror.js";
import { OP_CREATE, OP_DESTROY, type EntityOpQueue } from "./entity-op-queue.js";

/** The bridge calls the deferral makes when a queued op lands. */
export type EntityDeferralBridge = Pick<
  WasmBridgeImpl,
  "createEntity" | "deleteEntity" | "bulkSpawnWithTransforms" | "getEntityGeneration"
>;

/**
 * What the deferral reads and tells the entry. `open` is true while a chunk loop is open.
 * `noteSlot`, `bumpAlive` and `clearRows` move the counters the entry owns.
 * `hookCounts` is shared with the entry, so each read sees the live value.
 */
export interface EntityDeferralDeps {
  maxEntities: number;
  bridge: EntityDeferralBridge;
  mirror: Pick<EntityIdMirror, "tryAllocate" | "deallocate" | "generationOf">;
  queue: Pick<EntityOpQueue, "push" | "pushBulkSpawn">;
  open: () => boolean;
  /** An entity took slot `index`: the entry widens its slot span. */
  noteSlot: (index: number) => void;
  /** Entities were created or destroyed: the entry bumps its alive epoch by `count`. */
  bumpAlive: (count: number) => void;
  /** The simulated component rows of slot `index` are gone. */
  clearRows: (index: number) => void;
  emitDestroy: (id: EntityId) => unknown;
  emitSpawn: (id: EntityId) => void;
  emitBulkSpawn: (spawned: Uint32Array, generations: Uint32Array) => void;
  /** `entitySpawn` is listeners plus spies. Zero skips the spawn call. */
  hookCounts: { entitySpawn: number };
  reportInconsistent: (error: GwenWasmError) => void;
}

/**
 * The deferral side of the entity store. While a chunk loop is open it reserves the id
 * WASM will hand out and queues the op. When the loop closes the queue lands each op here.
 * @internal
 */
export class EntityDeferral {
  /** Above 0 while a landing op calls WASM, so those calls are not queued again. */
  private wasmDirect = 0;

  constructor(private readonly deps: EntityDeferralDeps) {}

  /** True while a landing op calls WASM. */
  get landing(): boolean {
    return this.wasmDirect > 0;
  }

  private deferring(): boolean {
    return this.deps.open() && this.wasmDirect === 0;
  }

  reserveCreate(): { index: number; generation: number } | undefined {
    if (!this.deferring()) return undefined;
    const reserved = this.deps.mirror.tryAllocate();
    if (reserved === null) {
      throw new GwenWasmError(
        CoreErrorCodes.ENTITY_LIMIT_REACHED,
        `Entity limit reached: ${this.deps.maxEntities}`,
        "create_entity",
        undefined,
      );
    }
    this.deps.noteSlot(reserved.index);
    this.deps.queue.push(OP_CREATE, reserved.index, reserved.generation, 0, 0);
    return reserved;
  }

  reserveDestroy(index: number, generation: number): boolean | undefined {
    if (!this.deferring()) return undefined;
    if (!this.deps.mirror.deallocate(index, generation)) return false;
    this.deps.clearRows(index);
    this.deps.queue.push(OP_DESTROY, index, generation, 0, 0);
    return true;
  }

  reserveBulkSpawn(positions: Float32Array, rotations: Float32Array): Uint32Array | undefined {
    if (!this.deferring()) return undefined;
    if (positions.length % 2 !== 0) return undefined;
    const count = positions.length / 2;
    if (rotations.length !== count) return undefined;
    if (count === 0) return new Uint32Array(0);
    const reservedIndices = new Uint32Array(count);
    const reservedGenerations = new Uint32Array(count);
    for (let cursor = 0; cursor < count; cursor += 1) {
      const reserved = this.deps.mirror.tryAllocate();
      if (reserved === null) {
        for (let undo = 0; undo < cursor; undo += 1) {
          this.deps.mirror.deallocate(reservedIndices[undo] ?? 0, reservedGenerations[undo] ?? 0);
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
      this.deps.noteSlot(reserved.index);
    }
    this.deps.queue.pushBulkSpawn(positions, rotations, reservedIndices, reservedGenerations);
    return new Uint32Array(reservedIndices);
  }

  reserveBulkDestroy(indices: Uint32Array): true | undefined {
    if (!this.deferring()) return undefined;
    for (let cursor = 0; cursor < indices.length; cursor += 1) {
      const index = indices[cursor] ?? 0;
      const generation = this.deps.mirror.generationOf(index);
      if (generation === null) continue;
      this.reserveDestroy(index, generation);
    }
    return true;
  }

  applyCreate(index: number, generation: number): void {
    const created = this.callWasm(() => this.deps.bridge.createEntity());
    if (created.index !== index || created.generation !== generation) this.faultCreate();
    this.deps.noteSlot(created.index);
    this.deps.bumpAlive(1);
    if (this.deps.hookCounts.entitySpawn !== 0) {
      this.deps.emitSpawn(createEntityId(index, generation));
    }
  }

  applyDestroy(index: number, generation: number): unknown {
    const deleted = this.callWasm(() => this.deps.bridge.deleteEntity(index, generation));
    if (!deleted) this.faultCreate();
    this.deps.bumpAlive(1);
    return this.deps.emitDestroy(createEntityId(index, generation));
  }

  applyBulkSpawn(
    positions: Float32Array,
    rotations: Float32Array,
    reserved: Uint32Array,
    generations: Uint32Array,
  ): void {
    const spawned = this.callWasm(() =>
      this.deps.bridge.bulkSpawnWithTransforms(positions, rotations),
    );
    if (spawned.length !== reserved.length) this.faultCreate();
    for (let cursor = 0; cursor < reserved.length; cursor += 1) {
      const index = spawned[cursor] ?? 0;
      if (index !== (reserved[cursor] ?? 0)) this.faultCreate();
      const generation = this.deps.bridge.getEntityGeneration(index);
      if (generation !== (generations[cursor] ?? 0)) this.faultCreate();
      this.deps.noteSlot(index);
    }
    this.deps.bumpAlive(spawned.length);
    if (this.deps.hookCounts.entitySpawn !== 0) this.deps.emitBulkSpawn(spawned, generations);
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
}
