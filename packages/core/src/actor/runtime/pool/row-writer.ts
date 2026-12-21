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

/**
 * Resets the rows of one pool's entities to the component defaults, then the prefab defaults.
 * It binds the bridge and the layouts once, on the first engine that has a `wasm:bridge`: a nested
 * function in the call would allocate on every acquire. The staging view is read on every call:
 * a `memory.grow` detaches the buffer of the view the engine had before.
 * The returned function takes the engine the pool is installed on, and an id of that engine.
 * `components` is read on every call: a hot reload replaces the prefab of the actor.
 */
export function createRowWriter(
  components: () => PrefabDefinition<readonly ComponentDef[]>["components"],
): (engine: RowEngine, id: EntityId) => void {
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

  return (engine, id) => {
    if (bridge === null) bind(engine);
    if (!bridge || !readPtr || !strings || !real) return;
    // The managed view of the engine: `.array` is rebuilt after a `memory.grow`.
    const view = componentStaging(real, readPtr);
    const index = entityIndex(id);
    const generation = entityGeneration(id);
    const entries = components();
    for (let i = 0; i < entries.length; i += 1) {
      const entry = uncheckedAt(entries, i);
      const name = entry.def.name;
      let typeId = types.get(name);
      if (typeId === undefined) {
        typeId = componentRegistryFor(real).getOrRegister(entry.def);
        types.set(name, typeId);
      }
      if (!bridge.hasComponent(index, generation, typeId)) continue;
      let layout = layouts.get(name);
      if (layout === undefined) {
        layout = computeSchemaLayout(entry.def.schema);
        layouts.set(name, layout);
      }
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
  };
}
