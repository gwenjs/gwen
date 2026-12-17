import { describe, expectTypeOf, it } from "vitest";
import type { GwenPluginEngine } from "@gwenjs/schema";

import type { GwenEngine } from "../../src/index";
import type * as Engine from "../../src/engine/types/engine";

/** Every key of `GwenEngine` on the base commit: 46 own members and the inherited ones. */
type FrozenKeys =
  | "activate"
  | "addComponent"
  | "advance"
  | "canSpawn"
  | "createEntity"
  | "createLiveQuery"
  | "createQuery"
  | "deactivate"
  | "debug"
  | "deltaTime"
  | "destroyEntity"
  | "disposables"
  | "errors"
  | "frame"
  | "frameCount"
  | "getCapacity"
  | "getComponent"
  | "getFPS"
  | "getOrRegisterComponent"
  | "getPlacementBridge"
  | "getStats"
  | "getWasmModule"
  | "hasComponent"
  | "hooks"
  | "inject"
  | "isAlive"
  | "isolated"
  | "loadWasmModule"
  | "logger"
  | "maxDeltaSeconds"
  | "maxEntities"
  | "memory"
  | "provide"
  | "rawFrameTime"
  | "reenable"
  | "registeredComponentTypes"
  | "removeComponent"
  | "run"
  | "start"
  | "startExternal"
  | "state"
  | "stop"
  | "targetFPS"
  | "time"
  | "timeScale"
  | "tryInject"
  | "unuse"
  | "use"
  | "variant"
  | "wasmInstance";

/** The base plus the ten facets, spelled out through a namespace import. */
type Sum = GwenPluginEngine &
  Engine.GwenEngineInstanceFacet &
  Engine.GwenEnginePluginsFacet &
  Engine.GwenEngineHooksFacet &
  Engine.GwenEngineContextFacet &
  Engine.GwenEngineLifecycleFacet &
  Engine.GwenEngineWasmModulesFacet &
  Engine.GwenEngineEcsFacet &
  Engine.GwenEngineConfigFacet &
  Engine.GwenEngineDisposablesFacet &
  Engine.GwenEngineStatsFacet;

describe("GwenEngine as the sum of its facets", () => {
  it("keyof GwenEngine equals the frozen member list", () => {
    expectTypeOf<keyof GwenEngine>().toEqualTypeOf<FrozenKeys>();
  });

  it("GwenEngine and the sum of base and facets are mutually assignable", () => {
    expectTypeOf<GwenEngine>().toExtend<Sum>();
    expectTypeOf<Sum>().toExtend<GwenEngine>();
    expectTypeOf<keyof Sum>().toEqualTypeOf<FrozenKeys>();
  });
});
