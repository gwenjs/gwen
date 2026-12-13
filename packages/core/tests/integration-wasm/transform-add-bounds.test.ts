/** On real wasm, a transform add at an index with no live entity throws `CORE:ENTITY_NOT_ALIVE`. */
import { describe, expect, it } from "vitest";

import { CoreErrorCodes } from "../../src/errors.generated.js";
import { GwenWasmError } from "../../src/core/error-classes/wasm.js";
import { toGwenWasmError } from "../../src/bridge/wasm-bridge.js";
import type { WasmEngineBase } from "../../src/bridge/wasm-bridge-types.js";
import { entityIndex } from "../../src/types/entity.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

/** Code and message of the error each export throws at `index`, mapped by the bridge. */
function refusals(wasm: WasmEngineBase, index: number): unknown[] {
  return [
    () => wasm.transform3d_add(index, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1),
    () => wasm.add_entity_transform(index, 0, 0, 0, 1, 1),
  ].map((add) => {
    try {
      add();
    } catch (error) {
      const mapped = toGwenWasmError(error, "transform_add", () => {});
      return mapped instanceof GwenWasmError ? [mapped.code, String(mapped.cause)] : mapped;
    }
    return "stored";
  });
}

describe("transform add on an index with no live entity", () => {
  it("both exports refuse a deleted slot and the first index past the entities", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const wasm = handle.bridge.engine();
      const has = (i: number) => [wasm.transform3d_has(i), wasm.has_entity_transform(i)];
      const live = entityIndex(handle.engine.createEntity());
      const deleted = handle.engine.createEntity();
      expect(handle.engine.destroyEntity(deleted)).toBe(true);
      for (const index of [entityIndex(deleted), entityIndex(deleted) + 1]) {
        const refused = [CoreErrorCodes.ENTITY_NOT_ALIVE, `Error: Entity ${index} is not alive`];
        expect(refusals(wasm, index)).toEqual([refused, refused]);
        expect(has(index)).toEqual([false, false]);
      }
      expect(refusals(wasm, live)).toEqual(["stored", "stored"]);
      expect(has(live)).toEqual([true, true]);
    } finally {
      await handle.dispose();
    }
  });

  it("two engines judge index 0 against their own entities", async () => {
    let withEntity: RealEngineHandle | undefined;
    let empty: RealEngineHandle | undefined;
    try {
      withEntity = await createRealEngine({ variant: "light", maxEntities: 4 });
      empty = await createRealEngine({ variant: "light", maxEntities: 4 });
      withEntity.engine.createEntity();
      const refused = [CoreErrorCodes.ENTITY_NOT_ALIVE, "Error: Entity 0 is not alive"];
      expect(refusals(withEntity.bridge.engine(), 0)).toEqual(["stored", "stored"]);
      expect(refusals(empty.bridge.engine(), 0)).toEqual([refused, refused]);
    } finally {
      try {
        await withEntity?.dispose();
      } finally {
        await empty?.dispose();
      }
    }
  });
});
