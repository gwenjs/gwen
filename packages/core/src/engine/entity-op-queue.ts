import type { ComponentDefinition, ComponentSchema } from "../schema.js";

/** ES2021 global. The core `lib` is ES2020, so its type is declared here. */
declare const AggregateError: new (errors: readonly unknown[], message: string) => Error;

export const OP_CREATE = 1;
export const OP_DESTROY = 2;
export const OP_ADD = 3;
export const OP_REMOVE = 4;
export const OP_DORMANT = 5;
export const OP_BULK_SPAWN = 6;
export const OP_CALLBACK = 7;

const NO_OP = 0xffffffff;

/** Arrays of one queued bulk spawn. */
export interface BulkSpawnOp {
  positions: Float32Array;
  rotations: Float32Array;
  indices: Uint32Array;
  generations: Uint32Array;
}

/**
 * What a flush asks the engine to do. The queue decodes its columns and calls one
 * method per op, in push order. Only `applyDestroy` returns: a value other than
 * `undefined` is a failure the flush collects.
 */
export interface EntityOpApplier {
  applyCreate(index: number, generation: number): void;
  applyDestroy(index: number, generation: number): unknown;
  applyAdd(
    index: number,
    generation: number,
    typeId: number,
    def: ComponentDefinition<ComponentSchema>,
    data: Record<string, unknown>,
  ): void;
  applyRemove(index: number, generation: number, typeId: number): void;
  applyDormant(index: number, generation: number, dormant: boolean): void;
  applyBulkSpawn(
    positions: Float32Array,
    rotations: Float32Array,
    indices: Uint32Array,
    generations: Uint32Array,
  ): void;
}

/** A queued add: the definition it was asked with and the fields given so far. */
export interface QueuedAdd {
  def: ComponentDefinition<ComponentSchema>;
  data: Record<string, unknown>;
}

/** Copy the own enumerable fields of a component partial. */
function copyOwnFields(data: Partial<Record<string, unknown>>): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const key in data) {
    if (!Object.prototype.hasOwnProperty.call(data, key)) continue;
    copy[key] = data[key];
  }
  return copy;
}

/**
 * Structural ops an engine queues while a chunk loop is open, kept in columns.
 * Create, destroy, add and remove ops chain per entity slot, newest first, so one
 * component lookup walks only that entity's ops. Bulk spawn, callback and dormancy
 * ops stay off the chains. The engine owns depth and flush state, and `clear()`.
 * @internal
 */
export class EntityOpQueue {
  private capacity = 0;
  private opCount = 0;
  /** Ops the running flush has applied, or is applying: those no longer wait. */
  private applied = 0;
  private kinds = new Uint8Array(0);
  private indexes = new Uint32Array(0);
  private generations = new Uint32Array(0);
  private types = new Uint32Array(0);
  private flags = new Uint8Array(0);
  /** Previous queued op for the same entity slot. `NO_OP` ends the list. */
  private prev = new Uint32Array(0);
  /** Last queued op for an entity slot. `NO_OP` means the list is empty. */
  private heads = new Uint32Array(0);
  private defs: (ComponentDefinition<ComponentSchema> | null)[] = [];
  private data: (Record<string, unknown> | null)[] = [];
  private bulks: (BulkSpawnOp | null)[] = [];
  /** Callback queued behind create and add. Cleared on flush so it cannot run twice. */
  private runs: ((() => void) | undefined)[] = [];
  /** Key comparisons while walking one entity's queued ops. */
  private walked = 0;
  /** Queued ops other than a dormancy toggle. */
  private structuralOps = 0;

  /** Queued ops. */
  get count(): number {
    return this.opCount;
  }

  /** Key comparisons made by `latestComponentOp` so far. `clear()` keeps them. */
  get compares(): number {
    return this.walked;
  }

  /** True when at least one queued op is not a dormancy toggle. */
  get structural(): boolean {
    return this.structuralOps > 0;
  }

  kindAt(slot: number): number {
    return this.kinds[slot] ?? 0;
  }

  addDataAt(slot: number): Record<string, unknown> | null {
    return this.data[slot] ?? null;
  }

  /** The queued add at `slot`, or `undefined` when that op is not an add. */
  addAt(slot: number): QueuedAdd | undefined {
    const def = this.defs[slot];
    const data = this.data[slot];
    return def && data ? { def, data } : undefined;
  }

  bulkAt(slot: number): BulkSpawnOp | null {
    return this.bulks[slot] ?? null;
  }

  callbackAt(slot: number): (() => void) | undefined {
    return this.runs[slot];
  }

  /** Queue one op and return its slot. Dormancy, bulk spawn and callback ops are not chained. */
  push(kind: number, index: number, generation: number, typeId: number, flag: number): number {
    const slot = this.opCount;
    this.ensureOps(slot + 1);
    this.kinds[slot] = kind;
    this.indexes[slot] = index;
    this.generations[slot] = generation;
    this.types[slot] = typeId;
    this.flags[slot] = flag;
    if (kind !== OP_DORMANT && kind !== OP_BULK_SPAWN && kind !== OP_CALLBACK) {
      this.ensureHeads(index);
      this.prev[slot] = this.heads[index] ?? NO_OP;
      this.heads[index] = slot;
    } else {
      this.prev[slot] = NO_OP;
    }
    if (kind !== OP_DORMANT) this.structuralOps += 1;
    this.opCount = slot + 1;
    return slot;
  }

  /** Queue an add. The queue keeps a copy of the own fields of `data`. */
  pushAdd(
    def: ComponentDefinition<ComponentSchema>,
    data: Partial<Record<string, unknown>>,
    index: number,
    generation: number,
    typeId: number,
  ): number {
    const slot = this.push(OP_ADD, index, generation, typeId, 0);
    this.defs[slot] = def;
    this.data[slot] = copyOwnFields(data);
    return slot;
  }

  /** Queue a bulk spawn. The queue copies the positions, rotations and indices. */
  pushBulkSpawn(
    positions: Float32Array,
    rotations: Float32Array,
    indices: Uint32Array,
    generations: Uint32Array,
  ): number {
    const slot = this.push(OP_BULK_SPAWN, 0, 0, 0, 0);
    this.bulks[slot] = {
      positions: new Float32Array(positions),
      rotations: new Float32Array(rotations),
      indices: new Uint32Array(indices),
      generations,
    };
    return slot;
  }

  pushCallback(run: () => void): number {
    const slot = this.push(OP_CALLBACK, 0, 0, 0, 0);
    this.runs[slot] = run;
    return slot;
  }

  /** Copy the own fields of `data` over the data of the queued add at `slot`. */
  patchAddData(slot: number, data: Partial<Record<string, unknown>>): void {
    const target = this.data[slot];
    const from = copyOwnFields(data);
    if (target === null || target === undefined) {
      this.data[slot] = from;
      return;
    }
    for (const key of Object.keys(from)) target[key] = from[key];
  }

  /** Newest waiting add, remove, or destroy for this slot and component. `-1` when none. */
  latestComponentOp(index: number, generation: number, typeId: number): number {
    let slot = this.headOf(index);
    while (slot !== NO_OP) {
      this.walked += 1;
      // Newest first: when this op is applied, every older one is too.
      if (slot < this.applied) break;
      if ((this.generations[slot] ?? 0) === generation) {
        const kind = this.kinds[slot] ?? 0;
        if (kind === OP_DESTROY) return slot;
        if ((kind === OP_ADD || kind === OP_REMOVE) && (this.types[slot] ?? 0) === typeId) {
          return slot;
        }
      }
      slot = this.prev[slot] ?? NO_OP;
    }
    return -1;
  }

  /**
   * Apply every op in push order, including the ops an applier call pushes meanwhile.
   * A deferred callback that throws, and a value `applyDestroy` returns, do not stop
   * the flush. One failure is rethrown as is, several as one `AggregateError`. Any
   * other throw propagates and later ops do not run. The caller calls `clear()`.
   * A queue of dormancy ops alone stays off the general decoder, so the steady state
   * allocates nothing.
   */
  flush(applier: EntityOpApplier): void {
    let failures: unknown[] | undefined;
    let cursor = 0;
    while (this.structuralOps === 0 && cursor < this.opCount) {
      applier.applyDormant(
        this.indexes[cursor] ?? 0,
        this.generations[cursor] ?? 0,
        (this.flags[cursor] ?? 0) === 1,
      );
      cursor += 1;
    }
    while (cursor < this.opCount) {
      const kind = this.kinds[cursor] ?? 0;
      const index = this.indexes[cursor] ?? 0;
      const generation = this.generations[cursor] ?? 0;
      const slot = cursor;
      cursor += 1;
      this.applied = cursor;
      if (kind === OP_CREATE) applier.applyCreate(index, generation);
      else if (kind === OP_DESTROY) {
        const error = applier.applyDestroy(index, generation);
        if (error !== undefined) (failures ??= []).push(error);
      } else if (kind === OP_ADD) this.applyAddAt(applier, slot, index, generation);
      else if (kind === OP_REMOVE) applier.applyRemove(index, generation, this.types[slot] ?? 0);
      else if (kind === OP_DORMANT) {
        applier.applyDormant(index, generation, (this.flags[slot] ?? 0) === 1);
      } else if (kind === OP_BULK_SPAWN) this.applyBulkAt(applier, slot);
      else if (kind === OP_CALLBACK) {
        try {
          this.runCallbackAt(slot);
        } catch (error) {
          (failures ??= []).push(error);
        }
      }
    }
    if (failures === undefined) return;
    if (failures.length === 1) throw failures[0];
    throw new AggregateError(failures, "Several deferred ops failed");
  }

  /** Drop every op and its payload. `compares` stays. */
  clear(): void {
    const count = this.opCount;
    for (let slot = 0; slot < count; slot += 1) {
      const index = this.indexes[slot] ?? 0;
      if (index < this.heads.length) this.heads[index] = NO_OP;
      const kind = this.kinds[slot];
      if (kind === OP_ADD) {
        this.defs[slot] = null;
        this.data[slot] = null;
      } else if (kind === OP_BULK_SPAWN) {
        this.bulks[slot] = null;
      } else if (kind === OP_CALLBACK) {
        this.runs[slot] = undefined;
      }
    }
    this.opCount = 0;
    this.applied = 0;
    this.structuralOps = 0;
  }

  private applyAddAt(
    applier: EntityOpApplier,
    slot: number,
    index: number,
    generation: number,
  ): void {
    const def = this.defs[slot];
    const data = this.data[slot];
    if (def === undefined || def === null || data === undefined || data === null) return;
    applier.applyAdd(index, generation, this.types[slot] ?? 0, def, data);
  }

  private applyBulkAt(applier: EntityOpApplier, slot: number): void {
    const bulk = this.bulks[slot];
    if (bulk === undefined || bulk === null) return;
    applier.applyBulkSpawn(bulk.positions, bulk.rotations, bulk.indices, bulk.generations);
  }

  private runCallbackAt(slot: number): void {
    const run = this.runs[slot];
    this.runs[slot] = undefined;
    if (run !== undefined) run();
  }

  private headOf(index: number): number {
    return this.heads[index] ?? NO_OP;
  }

  private ensureHeads(index: number): void {
    if (index < this.heads.length) return;
    let next = this.heads.length || 8;
    while (next <= index) next *= 2;
    const heads = new Uint32Array(next);
    heads.fill(NO_OP);
    heads.set(this.heads);
    this.heads = heads;
  }

  private ensureOps(needed: number): void {
    if (needed <= this.capacity) return;
    let next = this.capacity || 8;
    while (next < needed) next *= 2;
    const kinds = new Uint8Array(next);
    const indexes = new Uint32Array(next);
    const generations = new Uint32Array(next);
    const types = new Uint32Array(next);
    const flags = new Uint8Array(next);
    const prev = new Uint32Array(next);
    prev.fill(NO_OP);
    kinds.set(this.kinds);
    indexes.set(this.indexes);
    generations.set(this.generations);
    types.set(this.types);
    flags.set(this.flags);
    prev.set(this.prev);
    const defs: (ComponentDefinition<ComponentSchema> | null)[] = [];
    const data: (Record<string, unknown> | null)[] = [];
    const bulks: (BulkSpawnOp | null)[] = [];
    const runs: ((() => void) | undefined)[] = [];
    defs.length = next;
    data.length = next;
    bulks.length = next;
    runs.length = next;
    for (let slot = 0; slot < this.opCount; slot += 1) {
      defs[slot] = this.defs[slot] ?? null;
      data[slot] = this.data[slot] ?? null;
      bulks[slot] = this.bulks[slot] ?? null;
      runs[slot] = this.runs[slot];
    }
    this.kinds = kinds;
    this.indexes = indexes;
    this.generations = generations;
    this.types = types;
    this.flags = flags;
    this.prev = prev;
    this.defs = defs;
    this.data = data;
    this.bulks = bulks;
    this.runs = runs;
    this.capacity = next;
  }
}
