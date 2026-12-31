/**
 * Query result types a plugin names without `@gwenjs/core`: chunk columns, chunks,
 * the chunk query, the entity accessor and the live query.
 *
 * `@gwenjs/core` re-exports every name from its own entry. Its chunk query and
 * `createLiveQuery` return these types.
 *
 * @module
 */

import type { ComponentDef, InferComponent } from "./component-types.js";
import type { EntityId } from "./entity.js";

/**
 * Column views for one component in one chunk.
 * String, i64, and u64 fields are absent: reading them is a type error.
 */
export type ChunkColumns<D> = {
  [K in keyof SchemaOf<D> as ColumnOf<SchemaOf<D>[K]> extends never ? never : K]: ColumnOf<
    SchemaOf<D>[K]
  >;
};

type SchemaOf<D> = D extends { readonly schema: infer S } ? S : never;

type Vec2Cols = { readonly x: Float32Array; readonly y: Float32Array };
type Vec3Cols = { readonly x: Float32Array; readonly y: Float32Array; readonly z: Float32Array };
type Vec4Cols = {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly w: Float32Array;
};
type ColorCols = {
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  readonly a: Float32Array;
};

type EntityCols = { readonly index: Uint32Array; readonly generation: Uint32Array };

type ColumnOf<T> = T extends { readonly type: "f32" }
  ? Float32Array
  : T extends { readonly type: "f64" }
    ? Float64Array
    : T extends { readonly type: "i32" }
      ? Int32Array
      : T extends { readonly type: "u32" }
        ? Uint32Array
        : T extends { readonly type: "bool" }
          ? Uint8Array
          : T extends { readonly type: "vec2" }
            ? Vec2Cols
            : T extends { readonly type: "vec3" }
              ? Vec3Cols
              : T extends { readonly type: "vec4" }
                ? Vec4Cols
                : T extends { readonly type: "quat" }
                  ? Vec4Cols
                  : T extends { readonly type: "color" }
                    ? ColorCols
                    : T extends { readonly type: "entity" }
                      ? EntityCols
                      : never;

/** One matching archetype chunk. Invalid once the iterator steps past it. */
export interface QueryChunk<Defs extends readonly ComponentDef[]> {
  /**
   * The number of rows of the chunk.
   * For all of 1.x, it moves no memory and releases no query, and `get(D)` stays true until
   * another call.
   */
  readonly count: number;
  /**
   * The columns of `def` for the rows of the chunk. A published kit reads them once per chunk.
   * For all of 1.x, it moves no memory and releases no query, and `get(D)` stays true until
   * another call.
   */
  get<D extends Defs[number]>(def: D): ChunkColumns<D>;
  /**
   * The id of the entity of `row`.
   * For all of 1.x, it moves no memory and releases no query, and `get(D)` stays true until
   * another call.
   */
  entityId(row: number): EntityId;
}

/** Chunk iteration over the entities that have every def. */
export interface Query<Defs extends readonly ComponentDef[]> {
  readonly count: number;
  [Symbol.iterator](): Iterator<QueryChunk<Defs>>;
  each(): LiveQuery<EntityAccessor<Defs>>;
  /** The id of one matching entity, or `undefined`. Same rules as {@link Query.find}. */
  first(): EntityId | undefined;
  /**
   * The id of the first entity whose row passes `test`, or `undefined`. A query has no order,
   * dormant entities are skipped, and a structural change made by `test` applies when the
   * outermost loop or search ends. Throws `CORE:QUERY_INVALID` once the query is released.
   *
   * @example `enemies.find((c, row) => (c.get(Health).hp[row] ?? 0) <= 0)`
   */
  find(test: (chunk: QueryChunk<Defs>, row: number) => boolean): EntityId | undefined;
  /** Whether one row passes `test`. Same rules as {@link Query.find}. */
  some(test: (chunk: QueryChunk<Defs>, row: number) => boolean): boolean;
}

/**
 * Provides read access to a single entity's components during query iteration.
 *
 * Returned by {@link Query.each} or `createLiveQuery` on each iteration step.
 * A system query yields chunks, not accessors. The accessor is valid only
 * for the duration of the current iteration — do not cache it across frames.
 *
 * @example
 * ```typescript
 * onUpdate(() => {
 *   for (const e of entities) {
 *     const pos = e.get(Position)
 *     console.log(e.id, pos.x, pos.y)
 *   }
 * })
 * ```
 */
export interface EntityAccessor<C extends readonly ComponentDef[]> {
  /** The entity's unique ID. */
  readonly id: EntityId;
  /**
   * Retrieve a readonly snapshot of one component in this query. Dev builds deep-freeze it.
   * A definition that was not queried is a compile error.
   * A missing value at runtime is a bug: the query only yields entities that have every def.
   *
   * @param def - One of the component definitions passed to the query
   */
  get<D extends C[number]>(def: D): Readonly<InferComponent<D>>;
}

/**
 * Iterable of entity accessors from {@link Query.each} or `createLiveQuery`.
 *
 * The iterable is re-evaluated each time you iterate, reflecting the current
 * ECS state at that moment.
 *
 * @typeParam T - Entity accessor type
 */
export type LiveQuery<T> = Iterable<T>;
