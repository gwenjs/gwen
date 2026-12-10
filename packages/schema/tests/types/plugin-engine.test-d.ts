import { describe, expectTypeOf, it } from "vitest";
import type {
  ComponentDefinition,
  EngineErrorBus,
  EngineFrame,
  EngineLocal,
  EngineMemory,
  EntityAccessor,
  EntityId,
  GwenPlugin,
  GwenPluginEngine,
  GwenRuntimeHookName,
  GwenRuntimeHooks,
  IGwenLogger,
  LiveQuery,
  PluginHookBus,
  Query,
  Types,
  WasmSurfaceHandle,
} from "@gwenjs/schema";
import { GwenConfigError, GwenPluginNotFoundError } from "@gwenjs/schema";

type Body = ComponentDefinition<{ hp: typeof Types.f32 }>;
type Defs = readonly [Body];

declare const engine: GwenPluginEngine;
declare const plugin: GwenPlugin;
declare const id: EntityId;
declare const Actor: Body;
declare const local: EngineLocal<{ readonly n: number }>;
declare const surface: WasmSurfaceHandle;

describe("plugin engine contract", () => {
  it("a plugin typed with schema only calls every engine member", async () => {
    try {
      engine.provide("errors", engine.errors);
      expectTypeOf(engine.inject("errors")).toEqualTypeOf<EngineErrorBus>();
      expectTypeOf(engine.tryInject("memory")).toEqualTypeOf<EngineMemory | undefined>();
      expectTypeOf(engine.logger).toEqualTypeOf<IGwenLogger>();
      expectTypeOf(engine.run(() => 1)).toEqualTypeOf<number>();
      expectTypeOf(engine.use(plugin)).toEqualTypeOf<Promise<void>>();
      expectTypeOf(engine.unuse("name")).toEqualTypeOf<Promise<void>>();
      expectTypeOf(engine.stop()).toEqualTypeOf<Promise<void>>();
      expectTypeOf(engine.advance(0.016)).toEqualTypeOf<Promise<void>>();
      expectTypeOf(engine.errors).toEqualTypeOf<EngineErrorBus>();
      expectTypeOf(engine.memory).toEqualTypeOf<EngineMemory>();
      expectTypeOf(engine.frame).toEqualTypeOf<EngineFrame>();
      expectTypeOf(engine.debug).toEqualTypeOf<boolean>();
      expectTypeOf(engine.createEntity()).toEqualTypeOf<EntityId>();
      expectTypeOf(engine.destroyEntity(id)).toEqualTypeOf<boolean>();
      expectTypeOf(engine.isAlive(id)).toEqualTypeOf<boolean>();
      engine.addComponent(id, Actor, { hp: 1 });
      expectTypeOf(engine.getComponent(id, Actor)).toEqualTypeOf<
        Readonly<{ hp: number }> | undefined
      >();
      expectTypeOf(engine.hasComponent(id, Actor)).toEqualTypeOf<boolean>();
      expectTypeOf(engine.removeComponent(id, Actor)).toEqualTypeOf<boolean>();
      expectTypeOf(engine.createQuery([Actor] as const)).toEqualTypeOf<Query<Defs>>();
      expectTypeOf(engine.createLiveQuery([Actor] as const)).toEqualTypeOf<
        LiveQuery<EntityAccessor<Defs>>
      >();
      expectTypeOf(local.get(engine)).toEqualTypeOf<{ readonly n: number }>();
      expectTypeOf(surface.memory).toEqualTypeOf<WebAssembly.Memory | null>();
    } catch (error) {
      if (error instanceof GwenPluginNotFoundError) {
        expectTypeOf(error.pluginName).toEqualTypeOf<string>();
      } else if (error instanceof GwenConfigError) {
        expectTypeOf(error.field).toEqualTypeOf<string>();
      }
    }
  });

  it("start, loadWasmModule and wasm:bridge are not on the contract", () => {
    // @ts-expect-error -- `start` is core only
    engine.start();
    // @ts-expect-error -- `loadWasmModule` is core only
    engine.loadWasmModule({});
    // @ts-expect-error -- `wasm:bridge` is declared by core, not by schema
    engine.inject("wasm:bridge");
    expectTypeOf(engine.inject("errors")).toEqualTypeOf<EngineErrorBus>();
    expectTypeOf(engine.inject("memory")).toEqualTypeOf<EngineMemory>();
  });

  it("the hook bus carries callHook typed by the runtime hooks", () => {
    expectTypeOf(engine.hooks).toEqualTypeOf<PluginHookBus>();
    expectTypeOf(engine.hooks.hook<"engine:tick">)
      .parameter(1)
      .toEqualTypeOf<(dt: number) => void>();
    expectTypeOf(engine.hooks.removeHook<"engine:tick">)
      .parameter(1)
      .toEqualTypeOf<GwenRuntimeHooks["engine:tick"]>();
    expectTypeOf(engine.hooks.callHook<"engine:tick">).parameters.toEqualTypeOf<
      [event: "engine:tick", dt: number]
    >();
    expectTypeOf<Parameters<PluginHookBus["callHook"]>[0]>().toEqualTypeOf<GwenRuntimeHookName>();
    // @ts-expect-error -- an undeclared event name is an error
    engine.hooks.callHook("not-a-hook");
    // @ts-expect-error -- the argument of `engine:tick` is a number
    engine.hooks.callHook("engine:tick", "slow");
  });
});
