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
import type { PrefabDefinition } from "../define-prefab";
import type { ComponentDef } from "../../../system/runtime/define-system";

/** The engine type the registry, staging and string pool are keyed by. */
type RowEngine = GwenPluginEngine & GwenEngineHooksFacet;

/** Writes the rows of one pool's entities. `engine` is the one the pool is installed on. */
export interface RowWriter {
  /** Resets the rows of `id` to the component defaults, then the prefab defaults. */
  reset(engine: RowEngine, id: EntityId): void;
  /** Whether `id` holds the `def` row. True with no `wasm:bridge`: there is no row to lose. */
  holds(engine: RowEngine, id: EntityId, def: ComponentDef): boolean;
  /** Writes the fields of `row` on the `def` row of `id`. Nothing without that component. */
  patch(engine: RowEngine, id: EntityId, def: ComponentDef, row: object): void;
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
    reset(engine, id) {
      if (bridge === null) bind(engine);
      if (!bridge || !readPtr || !strings || !real) return;
      // The managed view of the engine: `.array` is rebuilt after a `memory.grow`.
      const view = componentStaging(real, readPtr);
      const index = entityIndex(id);
      const generation = entityGeneration(id);
      const entries = components();
      for (let i = 0; i < entries.length; i += 1) {
        const entry = uncheckedAt(entries, i);
        const typeId = typeOf(real, entry.def);
        if (!bridge.hasComponent(index, generation, typeId)) continue;
        const layout = layoutOf(entry.def);
        const defaults = entry.def.defaults;
        if (defaults) {
          bridge.readComponentStaged(index, generation, typeId);
          layout.patch(view, defaults, strings);
          bridge.writeComponentStaged(index, generation, typeId);
        }
        bridge.readComponentStaged(index, generation, typeId);
        layout.patch(view, entry.defaults, strings);
        bridge.writeComponentStaged(index, generation, typeId);
      }
    },

    holds(engine, id, def) {
      if (bridge === null) bind(engine);
      if (!bridge || !real) return true;
      return bridge.hasComponent(entityIndex(id), entityGeneration(id), typeOf(real, def));
    },

    patch(engine, id, def, row) {
      if (bridge === null) bind(engine);
      if (!bridge || !readPtr || !strings || !real) return;
      const view = componentStaging(real, readPtr);
      const index = entityIndex(id);
      const generation = entityGeneration(id);
      const typeId = typeOf(real, def);
      // False without the component: the row is not there to write.
      if (!bridge.readComponentStaged(index, generation, typeId)) return;
      layoutOf(def).patch(view, row, strings);
      bridge.writeComponentStaged(index, generation, typeId);
    },
  };
}
