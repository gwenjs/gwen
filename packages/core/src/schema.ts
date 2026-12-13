/**
 * GWEN Component Schema DSL
 *
 * Defines the static data structure of ECS components.
 * This DSL serves two purposes:
 * 1. Runtime TypeScript validation and type inference.
 * 2. Build-time WASM memory layout generation (by @gwenjs/cli).
 *
 * @example
 * ```typescript
 * import { defineComponent, Types, InferComponent } from '@gwenjs/core';
 *
 * export const Health = defineComponent({
 *   name: 'Health',
 *   schema: {
 *     current: Types.f32,
 *     max: Types.f32,
 *     isAlive: Types.bool
 *   }
 * });
 *
 * // Automatically infers: { current: number, max: number, isAlive: boolean }
 * export type HealthType = InferComponent<typeof Health>;
 * ```
 */

import { GwenError, NUMERIC_ACCESSORS, Types } from "@gwenjs/schema";
import type {
  ComponentBody,
  ComponentDefinition,
  ComponentSchema,
  NumericAccessor,
  SchemaType,
} from "@gwenjs/schema";
import { uncheckedAt } from "@gwenjs/kit";

import { CoreErrorCodes } from "./errors.generated";

// Declared once in `@gwenjs/schema`; core re-exports the same object and types.
export { Types } from "@gwenjs/schema";
export type {
  SchemaType,
  ComponentSchema,
  InferSchemaType,
  InferComponent,
  ComponentDefinition,
  ComponentBody,
} from "@gwenjs/schema";

export interface SchemaLayout<T> {
  byteLength: number;
  hasString: boolean;
  /**
   * Serialize `data` into `view` and return the total bytes written.
   * Always present — `computeSchemaLayout` unconditionally produces this function.
   */
  serialize: (data: T, view: DataView, strings: StringPoolManager) => number;
  /**
   * Deserialize a component from `view` and return the typed value.
   * Always present — `computeSchemaLayout` unconditionally produces this function.
   * `strings` is the caller's pool (one manager per engine).
   */
  deserialize: (view: DataView, strings: StringPoolManager) => T;
  /**
   * Write only the keys present in `data` into an already filled `view`.
   * Absent keys stay as they are. No object is allocated.
   */
  patch: (view: DataView, data: Partial<T>, strings: StringPoolManager) => void;
}

// ── Internal types for serialization ──────────────────────────────────────────

/** Possible JavaScript value for a schema field */
type FieldValue = number | bigint | boolean | string | Record<string, number>;

interface FieldMeta {
  type: SchemaType["type"];
  offset: number;
  byteLength: number;
}

/**
 * Handler for a specific schema type category.
 * Adding a new schema type only requires adding one entry here — no other code changes needed.
 */
interface SchemaTypeHandler {
  serialize(
    view: DataView,
    offset: number,
    value: unknown,
    typeObj: SchemaType,
    strings: StringPoolManager,
  ): void;
  deserialize(
    view: DataView,
    offset: number,
    typeObj: SchemaType,
    strings: StringPoolManager,
  ): FieldValue | Record<string, number>;
}

/**
 * Field names for each composite spatial type.
 *
 * Derived directly from `Types` to stay in sync automatically. Adding a new
 * composite type to `Types` is the single source of truth — no manual update here.
 */
const COMPOSITE_FIELDS: Record<string, readonly string[]> = Object.fromEntries(
  Object.values(Types)
    .filter(
      (t): t is Extract<(typeof Types)[keyof typeof Types], { fields: readonly string[] }> =>
        "fields" in t,
    )
    .map((t) => [t.type, t.fields]),
);

import type { StringPoolManager } from "./utils/string-pool.js";

/** The name of the `DataView` writer that pairs with each numeric reader. */
type NumericWriter = "setInt32" | "setUint32" | "setFloat32" | "setFloat64";

/** How one numeric accessor reads and writes a `number`, little-endian. */
interface NumericAccessorHandler {
  /** The writer name a descriptor must carry next to this reader. */
  readonly writer: NumericWriter;
  get(view: DataView, offset: number): number;
  set(view: DataView, offset: number, value: number): void;
}

/**
 * One handler per numeric accessor. `satisfies Record<NumericAccessor, ...>` makes a
 * missing accessor a type error here; {@link HandledNumericAccessor} states the same
 * to the type tests.
 */
export const NUMERIC_ACCESSOR_HANDLERS = {
  getInt32: {
    writer: "setInt32",
    get: (view, offset) => view.getInt32(offset, true),
    set: (view, offset, value) => view.setInt32(offset, value, true),
  },
  getUint32: {
    writer: "setUint32",
    get: (view, offset) => view.getUint32(offset, true),
    set: (view, offset, value) => view.setUint32(offset, value, true),
  },
  getFloat32: {
    writer: "setFloat32",
    get: (view, offset) => view.getFloat32(offset, true),
    set: (view, offset, value) => view.setFloat32(offset, value, true),
  },
  getFloat64: {
    writer: "setFloat64",
    get: (view, offset) => view.getFloat64(offset, true),
    set: (view, offset, value) => view.setFloat64(offset, value, true),
  },
} satisfies Record<NumericAccessor, NumericAccessorHandler>;

/** The accessors that have a handler. A missing one leaves a name in `Exclude<NumericAccessor, ...>`. */
export type HandledNumericAccessor = keyof typeof NUMERIC_ACCESSOR_HANDLERS;

const NUMERIC_ACCESSOR_NAMES: ReadonlySet<string> = new Set(NUMERIC_ACCESSORS);

function isNumericAccessor(name: unknown): name is NumericAccessor {
  return typeof name === "string" && NUMERIC_ACCESSOR_NAMES.has(name);
}

function unknownAccessor(field: string, accessor: unknown): never {
  throw new GwenError(
    CoreErrorCodes.SCHEMA_DESCRIPTOR_UNKNOWN,
    `Schema field "${field}" names the accessor "${String(accessor)}", which no numeric type uses.`,
    {
      composable: "defineComponent",
      hint: __GWEN_DEV__
        ? "Put a Types.* descriptor in the schema as it is; do not write `read` or `write` by hand."
        : undefined,
    },
  );
}

/** Picks the handler by the accessor literal. The `default` is typed `never`: a new accessor must add a `case`. */
function handlerOf(field: string, read: NumericAccessor): NumericAccessorHandler {
  switch (read) {
    case "getInt32":
      return NUMERIC_ACCESSOR_HANDLERS.getInt32;
    case "getUint32":
      return NUMERIC_ACCESSOR_HANDLERS.getUint32;
    case "getFloat32":
      return NUMERIC_ACCESSOR_HANDLERS.getFloat32;
    case "getFloat64":
      return NUMERIC_ACCESSOR_HANDLERS.getFloat64;
    default:
      return unknownAccessor(field, read);
  }
}

/**
 * Handler for the numeric types (f32, f64, i32, u32).
 * Resolved once per field when the layout is computed, so a serialize call allocates nothing.
 *
 * @throws {GwenError} `CORE:SCHEMA_DESCRIPTOR_UNKNOWN` when the `read` or `write` name of the
 *   descriptor is not an accessor of a numeric type.
 */
function numericHandlerFor(field: string, typeObj: SchemaType): SchemaTypeHandler {
  const read = "read" in typeObj ? typeObj.read : undefined;
  if (!isNumericAccessor(read)) return unknownAccessor(field, read);
  const accessor = handlerOf(field, read);
  const write = "write" in typeObj ? typeObj.write : undefined;
  if (write !== accessor.writer) return unknownAccessor(field, write);
  return {
    serialize(view, offset, value) {
      accessor.set(view, offset, Number(value));
    },
    deserialize(view, offset) {
      return accessor.get(view, offset);
    },
  };
}

/** One lane of the NULL entity reference: the largest u32. No live index reaches it (the entity count is capped), so a pair of two such lanes is never a live entity. */
const NULL_LANE = 4294967295;

/** An object read by string keys: each property is `unknown` until a `typeof` check names it. */
function isKeyed(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** The number at `key` of an object value, or `fallback` for any other value. */
function laneOf(value: unknown, key: string, fallback: number): number {
  if (!isKeyed(value)) return fallback;
  const lane = value[key];
  return typeof lane === "number" ? lane : fallback;
}

/** A bigint field takes a number or a bigint; any other value fails as `BigInt` does. */
function toBigInt(value: unknown): bigint {
  return typeof value === "bigint"
    ? value
    : BigInt(typeof value === "number" ? value : Number(value));
}

/** The pool a string descriptor writes to: persistent for `Types.persistentString`. */
function poolOf(typeObj: SchemaType, strings: StringPoolManager): StringPoolManager["scene"] {
  return "isPersistent" in typeObj && typeObj.isPersistent ? strings.persistent : strings.scene;
}

/**
 * Dispatch table mapping each schema type name to its serialize/deserialize handlers.
 * Defined once at module load — zero per-call allocation.
 *
 * A type with no entry here is numeric: {@link numericHandlerFor} resolves it per field.
 */
const SCHEMA_TYPE_HANDLERS: Record<string, SchemaTypeHandler> = {
  bool: {
    serialize(view, offset, value) {
      view.setInt8(offset, value ? 1 : 0);
    },
    deserialize(view, offset) {
      return view.getInt8(offset) !== 0;
    },
  },

  string: {
    serialize(view, offset, value, typeObj, strings) {
      const text = typeof value === "string" ? value : String(value ?? "");
      view.setInt32(offset, poolOf(typeObj, strings).intern(text), true);
    },
    deserialize(view, offset, typeObj, strings) {
      return poolOf(typeObj, strings).get(view.getInt32(offset, true));
    },
  },

  i64: {
    serialize(view, offset, value) {
      view.setBigInt64(offset, toBigInt(value), true);
    },
    deserialize(view, offset) {
      return view.getBigInt64(offset, true);
    },
  },

  u64: {
    serialize(view, offset, value) {
      view.setBigUint64(offset, toBigInt(value), true);
    },
    deserialize(view, offset) {
      return view.getBigUint64(offset, true);
    },
  },

  entity: {
    serialize(view, offset, value) {
      view.setUint32(offset, laneOf(value, "index", NULL_LANE), true);
      view.setUint32(offset + 4, laneOf(value, "generation", NULL_LANE), true);
    },
    deserialize(view, offset) {
      return { index: view.getUint32(offset, true), generation: view.getUint32(offset + 4, true) };
    },
  },

  // Composite spatial types share the same packed-f32 strategy.
  // Each is registered individually so the dispatch lookup is a direct key match.
  ...Object.fromEntries(
    Object.entries(COMPOSITE_FIELDS).map(([typeName, fields]) => [
      typeName,
      {
        serialize(view: DataView, offset: number, value: unknown) {
          for (let i = 0; i < fields.length; i++) {
            const field = fields[i];
            if (field !== undefined) {
              view.setFloat32(offset + i * 4, laneOf(value, field, 0), true);
            }
          }
        },
        deserialize(view: DataView, offset: number) {
          const composite: Record<string, number> = {};
          for (let i = 0; i < fields.length; i++) {
            const field = fields[i];
            if (field !== undefined) {
              composite[field] = view.getFloat32(offset + i * 4, true);
            }
          }
          return composite;
        },
      } satisfies SchemaTypeHandler,
    ]),
  ),
};

/**
 * True when `record` holds one entry per schema field, which is the whole shape `T`
 * of a component. The check is the count, so it costs nothing per field.
 */
function isWholeComponent<T extends Record<string, FieldValue>>(
  record: Record<string, FieldValue>,
  filled: number,
  expected: number,
): record is T {
  return filled === expected;
}

/**
 * Computes the byte layout of a component schema and its serializers.
 *
 * @throws {GwenError} `CORE:SCHEMA_DESCRIPTOR_UNKNOWN` when a numeric field names an accessor
 *   no numeric type uses. It is thrown here, before any value can be written.
 */
export function computeSchemaLayout<T extends Record<string, FieldValue>>(
  schema: ComponentSchema,
): Readonly<SchemaLayout<T>> {
  let offset = 0;
  const layout = new Map<string, FieldMeta>();

  const fields: Array<{ key: string; meta: FieldMeta; typeObj: SchemaType }> = [];
  for (const [key, typeObj] of Object.entries(schema)) {
    const meta: FieldMeta = { type: typeObj.type, offset, byteLength: typeObj.byteLength };
    layout.set(key, meta);
    fields.push({ key, meta, typeObj });
    offset += typeObj.byteLength;
  }

  const totalByteLength = offset;

  // Pre-resolve handlers per field so the hot per-frame loop does no map lookups.
  const handlers = fields.map(({ key, meta, typeObj }) => ({
    key,
    meta,
    typeObj,
    handler: SCHEMA_TYPE_HANDLERS[meta.type] ?? numericHandlerFor(key, typeObj),
  }));

  const serialize = (data: T, view: DataView, strings: StringPoolManager): number => {
    let bytesWritten = 0;
    for (const { key, meta, typeObj, handler } of handlers) {
      handler.serialize(view, meta.offset, data[key], typeObj, strings);
      bytesWritten += meta.byteLength;
    }
    return bytesWritten;
  };

  const deserialize = (view: DataView, strings: StringPoolManager): T => {
    const obj: Record<string, FieldValue> = {};
    let filled = 0;
    for (const { key, meta, typeObj, handler } of handlers) {
      obj[key] = handler.deserialize(view, meta.offset, typeObj, strings);
      filled += 1;
    }
    if (!isWholeComponent<T>(obj, filled, handlers.length)) {
      throw new GwenError(
        CoreErrorCodes.COMPONENT_LAYOUT_INVALID,
        `The layout read ${filled} of ${handlers.length} schema fields.`,
        { composable: "computeSchemaLayout" },
      );
    }
    return obj;
  };

  const patch = (view: DataView, data: Partial<T>, strings: StringPoolManager): void => {
    for (let index = 0; index < handlers.length; index += 1) {
      const field = uncheckedAt(handlers, index);
      if (!Object.prototype.hasOwnProperty.call(data, field.key)) continue;
      const value = data[field.key];
      if (value === undefined) continue;
      field.handler.serialize(view, field.meta.offset, value, field.typeObj, strings);
    }
  };

  return {
    byteLength: totalByteLength,
    hasString: fields.some(({ meta }) => meta.type === "string"),
    serialize,
    deserialize,
    patch,
  };
}

/**
 * Set of all valid `SchemaType.type` string values.
 * Used by {@link validateComponentSchema} for O(1) membership checks.
 * @internal
 */
const _VALID_SCHEMA_TYPES = new Set<string>(Object.values(Types).map((t) => t.type));

/**
 * Validates that every field in `schema` is a recognised {@link SchemaType} descriptor.
 *
 * Catches the most common authoring mistake — using a nested plain object instead of
 * a `Types.*` value — before the component reaches the WASM serialiser, where it
 * would silently corrupt memory.
 *
 * @param componentName - Name passed to `defineComponent`, used in the error message.
 * @param schema        - The schema object to validate.
 *
 * @throws {GwenError} When any field value is not a valid `SchemaType`.
 *
 * @example
 * ```ts
 * // ✅ Valid — each value is a Types.* descriptor:
 * defineComponent({ name: 'Pos', schema: { x: Types.f32, y: Types.f32 } })
 *
 * // ❌ Invalid — nested object instead of SchemaType:
 * defineComponent({ name: 'Pos', schema: { pos: { x: Types.f32 } } }) // throws
 * ```
 *
 * @internal Called by {@link defineComponent}.
 */
function _validateComponentSchema(componentName: string, schema: ComponentSchema): void {
  for (const [field, typeObj] of Object.entries(schema)) {
    if (
      typeObj === null ||
      typeof typeObj !== "object" ||
      !("type" in typeObj) ||
      !_VALID_SCHEMA_TYPES.has(typeObj.type)
    ) {
      throw new GwenError(
        CoreErrorCodes.INVALID_COMPONENT_SCHEMA,
        `Component "${componentName}" field "${field}" is not a SchemaType (nested plain object or other non-Types value).`,
        {
          composable: "defineComponent",
          hint: __GWEN_DEV__
            ? `Received ${JSON.stringify(typeObj)}. Example: { ${field}: Types.f32 }.`
            : undefined,
        },
      );
    }
  }
}

/** Stands in for the factory of a named component defined without one. Throws when called. */
function missingFactory(): never {
  throw new GwenError(
    CoreErrorCodes.DEFINITION_INCOMPLETE,
    "defineComponent(name, factory) needs a factory as second argument.",
    { composable: "defineComponent" },
  );
}

/**
 * Define an ECS component schema — two syntaxes supported.
 *
 * **Form 1 — direct object**:
 * ```ts
 * export const Position = defineComponent({
 *   name: 'position',
 *   schema: { x: Types.f32, y: Types.f32 },
 * });
 * ```
 *
 * **Form 2 — factory (required for dynamic schema)**:
 * ```ts
 * export const Position = defineComponent('position', () => ({
 *   schema: { x: Types.f32, y: Types.f32 },
 * }));
 * ```
 *
 * @param nameOrConfig Either a string name or a full ComponentDefinition
 * @param factory Optional factory function (required for Form 2)
 * @returns The component definition with schema and name.
 *   The same name may be defined again, with the same fields or different ones.
 *   The 129th name does not throw here. Each engine assigns the id and checks
 *   the 128-name budget the first time it uses a name; a later use with other
 *   lane bytes throws `CORE:COMPONENT_LAYOUT_INVALID`. Same lanes reuse the id
 *   and keep the bytes from the first use: a reordered field does not swap
 *   stored values, and `Types.persistentString` after `Types.string` still
 *   writes the string id into the scene pool.
 * @throws {GwenError} code `CORE:INVALID_COMPONENT_SCHEMA` when a field value
 *   is not a `SchemaType`.
 * @throws {GwenError} code `CORE:DEFINITION_INCOMPLETE` when `defineComponent(name)`
 *   is called without the factory. Before this check the call threw a `TypeError`.
 *
 * @example
 * ```ts
 * export const Health = defineComponent({
 *   name: 'health',
 *   schema: { current: Types.f32, max: Types.f32 }
 * });
 * type HealthData = InferComponent<typeof Health>;
 * ```
 */
export function defineComponent<const N extends string, S extends ComponentSchema>(
  config: Omit<ComponentDefinition<S, N>, "_typeId" | "_byteSize" | "_f32Stride" | "_fields">,
): ComponentDefinition<S, N>;

export function defineComponent<const N extends string, S extends ComponentSchema>(
  name: N,
  factory: () => ComponentBody<S>,
): ComponentDefinition<S, N>;

export function defineComponent<const N extends string, S extends ComponentSchema>(
  nameOrConfig:
    | N
    | Omit<ComponentDefinition<S, N>, "_typeId" | "_byteSize" | "_f32Stride" | "_fields">,
  factory?: () => ComponentBody<S>,
): ComponentDefinition<S, N> {
  let config: Omit<ComponentDefinition<S, N>, "_typeId" | "_byteSize" | "_f32Stride" | "_fields">;
  if (typeof nameOrConfig === "string") {
    config = { name: nameOrConfig, ...(factory ?? missingFactory)() };
  } else {
    config = nameOrConfig;
  }

  _validateComponentSchema(config.name, config.schema);

  const _typeId = 0;

  let byteOffset = 0;
  const _fields = Object.entries(config.schema).map(([fieldName, schemaType]) => {
    const field = { name: fieldName, type: schemaType.type, byteOffset };
    byteOffset += schemaType.byteLength;
    return field;
  });

  const _byteSize = byteOffset;
  const _f32Stride = _byteSize / 4;

  return {
    ...config,
    _typeId,
    _byteSize,
    _f32Stride,
    _fields,
  };
}
