import type { ComponentDef, EntityAccessor, InferComponent, LiveQuery } from "@gwenjs/schema";
import { uncheckedAt } from "@gwenjs/kit";
import { createEntityId, entityGeneration, entityIndex, type EntityId } from "../types/entity.js";
import type { WasmBridgeImpl } from "../bridge/wasm-bridge.js";

/** The bridge calls the queries make. */
export type EntityQueriesBridge = Pick<
  WasmBridgeImpl,
  | "storageGeneration"
  | "registerQuery"
  | "queryChunks"
  | "releaseQuery"
  | "isActive"
  | "isEntityDormant"
  | "getEntityGeneration"
  | "isAlive"
>;

/**
 * What the queries read. The counters are getters: each call reads the live value
 * of the entry, never a copy taken at construction.
 */
export interface EntityQueriesDeps {
  bridge: EntityQueriesBridge;
  /** The wasm type id of a component name, or `undefined` while it is not registered. */
  typeIdOf: (name: string) => number | undefined;
  linearMemory: () => WebAssembly.Memory | null;
  /** Bumps when an entity is created or destroyed. */
  aliveEpoch: () => number;
  /** One past the highest slot index the engine has allocated. */
  slotSpan: () => number;
  /** The row of `def` on `id`, as `getComponent` reads it. */
  read: <D extends ComponentDef>(id: EntityId, def: D) => Readonly<InferComponent<D>> | undefined;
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

function readResolvedEntityId(results: readonly EntityId[], index: number): EntityId {
  return uncheckedAt(results, index);
}

/**
 * Id lists and live queries of one engine. A component query is one wasm handle whose id
 * array is refilled when storage generation changes. An empty list reads the alive slots.
 * @internal
 */
export class EntityQueries {
  private readonly idLists = new Map<string, IdCache>();
  /** Component queries. Empty type lists stay in `idLists`. */
  private readonly memberLists = new Map<string, MemberCache>();

  constructor(private readonly deps: EntityQueriesDeps) {}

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
  createLiveQuery<const C extends readonly ComponentDef[]>(
    components: C,
    precomputedKey?: string,
  ): LiveQuery<EntityAccessor<C>> {
    const resolveIds = (): readonly EntityId[] => this.resolveIds(components, precomputedKey);
    const bridge = this.deps.bridge;
    const skipDormant = components.length === 0;
    const read = this.deps.read;
    const readComponent = <D extends C[number]>(id: EntityId, def: D): InferComponent<D> => {
      return read(id, def) as InferComponent<D>; // boundary: an entity this query returned holds every queried component, so the read finds it and undefined cannot occur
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
      const epoch = this.deps.aliveEpoch();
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

  /** Drop every component-query handle. Called from `engine:stop` while WASM is alive. */
  releaseQueries(): void {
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
    const typeIds: number[] = [];
    for (let index = 0; index < components.length; index += 1) {
      const def = components[index];
      if (def === undefined) continue;
      const typeId = this.deps.typeIdOf(def.name);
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
    const memory = this.deps.linearMemory();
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
    const span = this.deps.slotSpan();
    for (let index = 0; index < span; index += 1) {
      const generation = bridge.getEntityGeneration(index);
      if (!bridge.isAlive(index, generation)) continue;
      ids.push(createEntityId(index, generation));
    }
    return ids;
  }
}
