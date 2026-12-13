/**
 * Component schema types — declared once here, re-exported by `@gwenjs/core`.
 *
 * `Types` is the constant plugins put in a component schema; the other names type
 * what `defineComponent` builds from it. The values `defineComponent` and
 * `computeSchemaLayout`, and `SchemaLayout` (it reads a core class), stay in core.
 */

// Supported scalar types for WASM memory layout
export const Types = {
  f32: {
    type: "f32" as const,
    byteLength: 4,
    read: "getFloat32" as const,
    write: "setFloat32" as const,
  },
  f64: {
    type: "f64" as const,
    byteLength: 8,
    read: "getFloat64" as const,
    write: "setFloat64" as const,
  },
  i32: {
    type: "i32" as const,
    byteLength: 4,
    read: "getInt32" as const,
    write: "setInt32" as const,
  },
  i64: {
    type: "i64" as const,
    byteLength: 8,
    read: "getBigInt64" as const,
    write: "setBigInt64" as const,
  },
  u32: {
    type: "u32" as const,
    byteLength: 4,
    read: "getUint32" as const,
    write: "setUint32" as const,
  },
  u64: {
    type: "u64" as const,
    byteLength: 8,
    read: "getBigUint64" as const,
    write: "setBigUint64" as const,
  },
  bool: {
    type: "bool" as const,
    byteLength: 1,
    read: "getInt8" as const,
    write: "setInt8" as const,
  },
  string: {
    type: "string" as const,
    byteLength: 4,
    read: "getString" as const,
    write: "setString" as const,
  },
  /**
   * Persistent string — survives scene transitions.
   *
   * **⚠️ Use sparingly!** Only for cross-scene data like:
   * - Player names from save files
   * - User preferences
   * - Configuration loaded once at startup
   *
   * Default to `Types.string` (scene-scoped) unless you explicitly need persistence.
   */
  persistentString: {
    type: "string" as const,
    byteLength: 4,
    read: "getString" as const,
    write: "setString" as const,
    isPersistent: true, // Flag for computeSchemaLayout to select the persistent pool
  },

  // ── Spatial primitives ──────────────────────────────────────────────────────
  // Use these in components instead of declaring separate f32 fields.
  // Serialized as packed f32 arrays; read/write are intentionally absent
  // (handled by the schema serializer as packed f32 arrays).

  /** 2D vector — serialized as 2 × f32 (x, y). */
  vec2: { type: "vec2" as const, byteLength: 8, fields: ["x", "y"] as const },
  /** 3D vector — serialized as 3 × f32 (x, y, z). */
  vec3: { type: "vec3" as const, byteLength: 12, fields: ["x", "y", "z"] as const },
  /** 4D vector — serialized as 4 × f32 (x, y, z, w). */
  vec4: { type: "vec4" as const, byteLength: 16, fields: ["x", "y", "z", "w"] as const },
  /** Quaternion — serialized as 4 × f32 (x, y, z, w). Identity: (0, 0, 0, 1). */
  quat: { type: "quat" as const, byteLength: 16, fields: ["x", "y", "z", "w"] as const },
  /** RGBA color — serialized as 4 × f32 (r, g, b, a). Range [0, 1] per channel. */
  color: { type: "color" as const, byteLength: 16, fields: ["r", "g", "b", "a"] as const },
  // ── Entity reference ────────────────────────────────────────────────────────
  // Two u32 lanes with its own serialize handler. No `fields` array here:
  // COMPOSITE_FIELDS would register a packed-f32 handler for it.

  /**
   * Reference to another entity — two u32 lanes (index, generation).
   * A field with no default, left out of the first `addComponent`, is the NULL
   * reference (both lanes 4294967295). A later `addComponent` keeps the stored
   * value of a key it leaves out.
   */
  entity: { type: "entity" as const, byteLength: 8 },
};

// Shared by every component schema: game code must not be able to change it.
[Types.vec2, Types.vec3, Types.vec4, Types.quat, Types.color].forEach((t) =>
  Object.freeze(t.fields),
);
Object.values(Types).forEach(Object.freeze);
Object.freeze(Types);

export type SchemaType = (typeof Types)[keyof typeof Types];

/**
 * The four `DataView` readers a numeric `Types` descriptor can name in `read`.
 * Each reads a `number`. `i64` and `u64` name bigint readers and are not listed.
 */
export const NUMERIC_ACCESSORS = Object.freeze([
  "getInt32",
  "getUint32",
  "getFloat32",
  "getFloat64",
] as const);

/** One of the {@link NUMERIC_ACCESSORS} names. */
export type NumericAccessor = (typeof NUMERIC_ACCESSORS)[number];

export interface ComponentSchema {
  [field: string]: SchemaType;
}

/**
 * Maps a `SchemaType` to its corresponding TypeScript value type.
 *
 * - `bool` → `boolean`
 * - `string` → `string`
 * - `i64` / `u64` → `bigint`
 * - `vec2` → `{ x: number; y: number }`
 * - `vec3` → `{ x: number; y: number; z: number }`
 * - `vec4` / `quat` → `{ x: number; y: number; z: number; w: number }`
 * - `color` → `{ r: number; g: number; b: number; a: number }`
 * - `entity` → `{ index: number; generation: number }`
 * - all other numeric types → `number`
 */
export type InferSchemaType<T extends SchemaType> = T["type"] extends "bool"
  ? boolean
  : T["type"] extends "string"
    ? string
    : T["type"] extends "i64" | "u64"
      ? bigint
      : T["type"] extends "vec2"
        ? { x: number; y: number }
        : T["type"] extends "vec3"
          ? { x: number; y: number; z: number }
          : T["type"] extends "vec4" | "quat"
            ? { x: number; y: number; z: number; w: number }
            : T["type"] extends "color"
              ? { r: number; g: number; b: number; a: number }
              : T["type"] extends "entity"
                ? { index: number; generation: number }
                : number;

/**
 * Extracts the TypeScript interface from a ComponentDefinition.
 */
export type InferComponent<D extends ComponentDefinition<ComponentSchema>> = {
  [K in keyof D["schema"]]: InferSchemaType<D["schema"][K]>;
};

/**
 * Definition of an ECS component with a typed schema and optional default values.
 *
 * @typeParam S - The component schema mapping field names to `SchemaType` descriptors.
 *
 * @example
 * ```ts
 * const Transform = defineComponent({
 *   name: 'Transform',
 *   schema: { position: Types.vec3, rotation: Types.quat },
 *   defaults: {
 *     position: { x: 0, y: 0, z: 0 },
 *     rotation: { x: 0, y: 0, z: 0, w: 1 },
 *   },
 * });
 * ```
 */
export interface ComponentDefinition<S extends ComponentSchema, Name extends string = string> {
  readonly name: Name;
  readonly schema: S;
  /**
   * Optional default field values applied by `api.component.set()` when the
   * component does not yet exist on the entity (upsert behaviour).
   *
   * Defaults are merged left-to-right: `{ ...defaults, ...patch }`.
   */
  readonly defaults?: Partial<{ [K in keyof S]: InferSchemaType<S[K]> }>;
  /**
   * Not a WASM type id. Runtime ids come from the current engine's
   * `getOrRegisterComponent(name)`. Kept so existing definition objects still
   * have the field; the value is always `0`.
   *
   * @internal
   */
  readonly _typeId: number;
  /**
   * Total byte size of one component instance in the WASM linear memory layout.
   *
   * @internal
   */
  readonly _byteSize: number;
  /**
   * Number of Float32 slots per entity (`_byteSize / 4`).
   *
   * Only valid for schemas composed of f32-aligned fields (f32, i32, u32, f64, etc.).
   * Sub-word fields (`bool`, 1 byte) produce non-integer strides — the optimizer
   * skips components with fractional strides.
   *
   * @internal
   */
  readonly _f32Stride: number;
  /**
   * Ordered field descriptors matching WASM memory layout (same order as schema keys).
   *
   * @internal
   */
  readonly _fields: ReadonlyArray<{
    readonly name: string;
    readonly type: string;
    readonly byteOffset: number;
  }>;
}

/**
 * Body of a ComponentDefinition without the `name` or computed metadata fields — used by factory form.
 */
export type ComponentBody<S extends ComponentSchema> = Omit<
  ComponentDefinition<S>,
  "name" | "_typeId" | "_byteSize" | "_f32Stride" | "_fields"
>;

/** A component selector accepted by `useQuery`. */
export type ComponentDef = ComponentDefinition<ComponentSchema>;
