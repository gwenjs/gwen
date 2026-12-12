import type { ComponentDef, InferComponent } from "@gwenjs/schema";
import { computeSchemaLayout, type SchemaLayout } from "../schema.js";
import { entityGeneration, entityIndex, type EntityId } from "../types/entity.js";
import type { StringPoolManager } from "../utils/string-pool.js";
import type { WasmBridgeImpl } from "../bridge/wasm-bridge.js";

/** The layout of one component and the scratch record its cold writes reuse. */
export interface StoredLayout {
  layout: SchemaLayout<Record<string, unknown>>;
  scratch: Record<string, unknown>;
}

/** What the rows read: the staging calls of the bridge, and the view and pool of one engine. */
export interface EntityComponentRowsDeps {
  bridge: Pick<WasmBridgeImpl, "readComponentStaged" | "writeComponentStaged">;
  /** The staging view. Read on each call, since it rebuilds after a memory grow. */
  staging: () => DataView;
  strings: () => StringPoolManager;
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
 * Component layouts by name, and the reads and in-place patches that go through the staging view.
 * One instance per engine, so two engines never share a layout or a scratch record.
 * @internal
 */
export class EntityComponentRows {
  private readonly layouts = new Map<string, StoredLayout>();

  constructor(private readonly deps: EntityComponentRowsDeps) {}

  /** The layout of `def`, computed once per component name. */
  stored(def: ComponentDef): StoredLayout {
    const existing = this.layouts.get(def.name);
    if (existing !== undefined) return existing;
    const layout = computeSchemaLayout(def.schema) as SchemaLayout<Record<string, unknown>>; // boundary: the layouts map holds every component schema under one value type, so the field types of this schema are widened to Record<string, unknown>
    const scratch: Record<string, unknown> = {};
    const stored = { layout, scratch };
    this.layouts.set(def.name, stored);
    return stored;
  }

  /** In-place lane write. Only the keys of `data` change. Kept small so the call allocates nothing. */
  patchPresent(
    def: ComponentDef,
    data: Partial<Record<string, unknown>>,
    index: number,
    generation: number,
    typeId: number,
  ): void {
    const stored = this.stored(def);
    const view = this.deps.staging();
    this.deps.bridge.readComponentStaged(index, generation, typeId);
    stored.layout.patch(view, data, this.deps.strings());
    this.deps.bridge.writeComponentStaged(index, generation, typeId);
  }

  /** A snapshot of the row, or `undefined` when the entity holds no such row. */
  snapshot<D extends ComponentDef>(
    id: EntityId,
    typeId: number,
    def: D,
  ): Readonly<InferComponent<D>> | undefined {
    if (!this.deps.bridge.readComponentStaged(entityIndex(id), entityGeneration(id), typeId)) {
      return undefined;
    }
    const stored = this.stored(def);
    const value = stored.layout.deserialize(this.deps.staging(), this.deps.strings());
    return freezeSnapshot(value) as Readonly<InferComponent<D>>; // boundary: the layout is stored by component name as a record, so deserialize returns Record<string, unknown> where the schema of def gives the field types
  }
}
