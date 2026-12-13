import { createEntityId, type EntityId } from "../types/entity.js";
import type { WasmBridgeImpl } from "../bridge/wasm-bridge.js";
import { CoreErrorCodes } from "../errors.generated.js";
import { GwenWasmError } from "../core/error-classes/wasm.js";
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
 * `landing` is true while a landing op calls WASM, so those calls are not queued again.
 * @internal
 */
export interface EntityDeferral {
  readonly landing: boolean;
  reserveCreate(): { index: number; generation: number } | undefined;
  reserveDestroy(index: number, generation: number): boolean | undefined;
  reserveBulkSpawn(positions: Float32Array, rotations: Float32Array): Uint32Array | undefined;
  reserveBulkDestroy(indices: Uint32Array): true | undefined;
  applyCreate(index: number, generation: number): void;
  applyDestroy(index: number, generation: number): unknown;
  applyBulkSpawn(
    positions: Float32Array,
    rotations: Float32Array,
    reserved: Uint32Array,
    generations: Uint32Array,
  ): void;
}

/** A closure factory, not a class: the light bundle keeps every byte of this unit. */
export function createEntityDeferral(deps: EntityDeferralDeps): EntityDeferral {
  /** Above 0 while a landing op calls WASM, so those calls are not queued again. */
  let wasmDirect = 0;

  function deferring(): boolean {
    return deps.open() && wasmDirect === 0;
  }

  function callWasm<T>(run: () => T): T {
    wasmDirect += 1;
    try {
      return run();
    } finally {
      wasmDirect -= 1;
    }
  }

  function faultCreate(): never {
    const error = new GwenWasmError(
      CoreErrorCodes.STORAGE_INCONSISTENT,
      "Storage inconsistent: site defer-create",
      "create_entity",
      undefined,
    );
    deps.reportInconsistent(error);
    throw error;
  }

  function reserveCreate(): { index: number; generation: number } | undefined {
    if (!deferring()) return undefined;
    const reserved = deps.mirror.tryAllocate();
    if (reserved === null) {
      throw new GwenWasmError(
        CoreErrorCodes.ENTITY_LIMIT_REACHED,
        `Entity limit reached: ${deps.maxEntities}`,
        "create_entity",
        undefined,
      );
    }
    deps.noteSlot(reserved.index);
    deps.queue.push(OP_CREATE, reserved.index, reserved.generation, 0, 0);
    return reserved;
  }

  function reserveDestroy(index: number, generation: number): boolean | undefined {
    if (!deferring()) return undefined;
    if (!deps.mirror.deallocate(index, generation)) return false;
    deps.clearRows(index);
    deps.queue.push(OP_DESTROY, index, generation, 0, 0);
    return true;
  }

  function reserveBulkSpawn(
    positions: Float32Array,
    rotations: Float32Array,
  ): Uint32Array | undefined {
    if (!deferring()) return undefined;
    if (positions.length % 2 !== 0) return undefined;
    const count = positions.length / 2;
    if (rotations.length !== count) return undefined;
    if (count === 0) return new Uint32Array(0);
    const reservedIndices = new Uint32Array(count);
    const reservedGenerations = new Uint32Array(count);
    for (let cursor = 0; cursor < count; cursor += 1) {
      const reserved = deps.mirror.tryAllocate();
      if (reserved === null) {
        for (let undo = 0; undo < cursor; undo += 1) {
          deps.mirror.deallocate(reservedIndices[undo] ?? 0, reservedGenerations[undo] ?? 0);
        }
        throw new GwenWasmError(
          CoreErrorCodes.ENTITY_LIMIT_REACHED,
          `Entity limit reached: ${deps.maxEntities}`,
          "bulk_spawn_with_transforms",
          undefined,
        );
      }
      reservedIndices[cursor] = reserved.index;
      reservedGenerations[cursor] = reserved.generation;
      deps.noteSlot(reserved.index);
    }
    deps.queue.pushBulkSpawn(positions, rotations, reservedIndices, reservedGenerations);
    return new Uint32Array(reservedIndices);
  }

  function reserveBulkDestroy(indices: Uint32Array): true | undefined {
    if (!deferring()) return undefined;
    for (let cursor = 0; cursor < indices.length; cursor += 1) {
      const index = indices[cursor] ?? 0;
      const generation = deps.mirror.generationOf(index);
      if (generation === null) continue;
      reserveDestroy(index, generation);
    }
    return true;
  }

  function applyCreate(index: number, generation: number): void {
    const created = callWasm(() => deps.bridge.createEntity());
    if (created.index !== index || created.generation !== generation) faultCreate();
    deps.noteSlot(created.index);
    deps.bumpAlive(1);
    if (deps.hookCounts.entitySpawn !== 0) deps.emitSpawn(createEntityId(index, generation));
  }

  function applyDestroy(index: number, generation: number): unknown {
    const deleted = callWasm(() => deps.bridge.deleteEntity(index, generation));
    if (!deleted) faultCreate();
    deps.bumpAlive(1);
    return deps.emitDestroy(createEntityId(index, generation));
  }

  function applyBulkSpawn(
    positions: Float32Array,
    rotations: Float32Array,
    reserved: Uint32Array,
    generations: Uint32Array,
  ): void {
    const spawned = callWasm(() => deps.bridge.bulkSpawnWithTransforms(positions, rotations));
    if (spawned.length !== reserved.length) faultCreate();
    for (let cursor = 0; cursor < reserved.length; cursor += 1) {
      const index = spawned[cursor] ?? 0;
      if (index !== (reserved[cursor] ?? 0)) faultCreate();
      const generation = deps.bridge.getEntityGeneration(index);
      if (generation !== (generations[cursor] ?? 0)) faultCreate();
      deps.noteSlot(index);
    }
    deps.bumpAlive(spawned.length);
    if (deps.hookCounts.entitySpawn !== 0) deps.emitBulkSpawn(spawned, generations);
  }

  return {
    get landing(): boolean {
      return wasmDirect > 0;
    },
    reserveCreate,
    reserveDestroy,
    reserveBulkSpawn,
    reserveBulkDestroy,
    applyCreate,
    applyDestroy,
    applyBulkSpawn,
  };
}
