import type { GwenPluginEngine } from "@gwenjs/schema";
import { unwrapEngine } from "../../../engine/engine-local";
import type { GwenEngineHooksFacet } from "../../../engine/types/engine";
import { componentStaging } from "../../../engine/chunk-lanes";
import { componentRegistryFor } from "../../../engine/engine-component-registry";
import type { EntityId } from "../../../engine/engine-api";
import type { WasmBridgeImpl } from "../../../bridge/wasm-bridge";
import { computeSchemaLayout } from "../../../schema.js";
import { stringPoolFor } from "../../../engine/string-pool-for.js";
import { entityGeneration, entityIndex } from "../../../types/entity";
import { uncheckedAt } from "@gwenjs/kit";
import { PREFAB_INIT, type AnyPrefab, type PrefabDefinition } from "../define-prefab";
import type { ComponentDef } from "../../../system/runtime/define-system";
import { isRecord } from "../../../utils/guards.js";
import { initRow, type InitRun } from "../prefab-init";
import { listedBefore } from "../prefab-rows";

/** The engine type the registry, staging and string pool are keyed by. */
type RowEngine = GwenPluginEngine & GwenEngineHooksFacet;

/** Writes the rows of one pool's entities. `engine` is the one the pool is installed on. */
export interface RowWriter {
  /**
   * Writes each prefab component of `id` once: the component defaults, then the prefab defaults,
   * then the row `run` holds for it. A component `run` has a row for must be on `id`, unless `id`
   * is dead.
   */
  reset(engine: RowEngine, id: EntityId, run?: InitRun | null): void;
  /** Whether `id` holds the `def` row. True with no `wasm:bridge`: there is no row to lose. */
  holds(engine: RowEngine, id: EntityId, def: ComponentDef): boolean;
}

function gives(values: unknown, key: string): boolean {
  return (
    isRecord(values) &&
    Object.prototype.hasOwnProperty.call(values, key) &&
    values[key] !== undefined
  );
}

/** Whether `row` and the defaults of `slot` give every field: the stored row is then not needed. */
function givesEveryField(slot: AnyPrefab["components"][number], row: object): boolean {
  for (const key in slot.def.schema) {
    if (gives(row, key) || gives(slot.defaults, key) || gives(slot.def.defaults, key)) continue;
    return false;
  }
  return true;
}

/**
 * The row writer of one pool.
 * It binds the bridge and the layouts once, on the first engine that has a `wasm:bridge`: a nested
 * function in the call would allocate on every acquire. The staging view is read on every call:
 * a `memory.grow` detaches the buffer of the view the engine had before.
 * `components` is read on every `reset`: a hot reload replaces the prefab of the actor.
 */
export function createRowWriter(
  components: () => PrefabDefinition<readonly ComponentDef[]>["components"],
): RowWriter {
  let real: RowEngine | null = null;
  let bridge: WasmBridgeImpl | null = null;
  let readPtr: (() => number) | null = null;
  let strings: ReturnType<typeof stringPoolFor> | null = null;
  const types = new Map<string, number>();
  const layouts = new Map<string, ReturnType<typeof computeSchemaLayout>>();

  function bind(engine: RowEngine): void {
    const unwrapped = unwrapEngine(engine);
    const found = unwrapped.tryInject("wasm:bridge");
    if (!found) return;
    real = unwrapped;
    bridge = found;
    readPtr = () => found.componentStagingPtr();
    strings = stringPoolFor(unwrapped);
  }

  function typeOf(owner: RowEngine, def: ComponentDef): number {
    let typeId = types.get(def.name);
    if (typeId === undefined) {
      typeId = componentRegistryFor(owner).getOrRegister(def);
      types.set(def.name, typeId);
    }
    return typeId;
  }

  function layoutOf(def: ComponentDef): ReturnType<typeof computeSchemaLayout> {
    let layout = layouts.get(def.name);
    if (layout === undefined) {
      layout = computeSchemaLayout(def.schema);
      layouts.set(def.name, layout);
    }
    return layout;
  }

  return {
    reset(engine, id, run) {
      if (bridge === null) bind(engine);
      if (!bridge || !readPtr || !strings || !real) return;
      const index = entityIndex(id);
      const generation = entityGeneration(id);
      const entries = components();
      for (let i = 0; i < entries.length; i += 1) {
        if (listedBefore(entries, i)) continue;
        const entry = uncheckedAt(entries, i);
        const typeId = typeOf(real, entry.def);
        const row = PREFAB_INIT && run ? initRow(run, entry) : undefined;
        // A whole `init` row needs no read: `refuseLostRows` saw its component. Else the read
        // keeps the other fields, and is false without the component.
        if (
          (row === undefined || !givesEveryField(entry, row)) &&
          !bridge.readComponentStaged(index, generation, typeId)
        ) {
          continue;
        }
        // The managed view of the engine: `.array` is rebuilt after a `memory.grow`.
        const view = componentStaging(real, readPtr);
        const layout = layoutOf(entry.def);
        for (let j = i; j < entries.length; j += 1) {
          const listed = uncheckedAt(entries, j);
          if (listed.def.name !== entry.def.name) continue;
          if (listed.def.defaults) layout.patch(view, listed.def.defaults, strings);
          layout.patch(view, listed.defaults, strings);
        }
        if (row !== undefined) layout.patch(view, row, strings);
        bridge.writeComponentStaged(index, generation, typeId);
      }
    },

    holds(engine, id, def) {
      if (bridge === null) bind(engine);
      if (!bridge || !real) return true;
      return bridge.hasComponent(entityIndex(id), entityGeneration(id), typeOf(real, def));
    },
  };
}
