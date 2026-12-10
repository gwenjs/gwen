import { describe, expectTypeOf, it } from "vitest";
import type {
  ChunkColumns,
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
  GwenServiceKey,
  IGwenLogger,
  LiveQuery,
  PluginHookBus,
  Query,
  QueryChunk,
  Types,
} from "@gwenjs/schema";
import { GwenConfigError, GwenPluginNotFoundError } from "@gwenjs/schema";

type Body = ComponentDefinition<{
  pos: typeof Types.vec2;
  hp: typeof Types.f32;
  tag: typeof Types.string;
}>;

declare const engine: GwenPluginEngine;
declare const plugin: GwenPlugin;
declare const id: EntityId;
declare const logger: IGwenLogger;
declare const local: EngineLocal<number>;
declare const Actor: Body;
declare const Other: ComponentDefinition<{ speed: typeof Types.f32 }>;

describe("a plugin typed with schema only", () => {
  it("a plugin typed with schema only calls every engine member", async () => {
    expectTypeOf(engine.use(plugin)).toEqualTypeOf<Promise<void>>();
    expectTypeOf(engine.unuse("name")).toEqualTypeOf<Promise<void>>();
    expectTypeOf(engine.stop()).toEqualTypeOf<Promise<void>>();
    expectTypeOf(engine.advance(1 / 60)).toEqualTypeOf<Promise<void>>();
    expectTypeOf(engine.errors).toEqualTypeOf<EngineErrorBus>();
    expectTypeOf(engine.memory).toEqualTypeOf<EngineMemory>();
    expectTypeOf(engine.frame).toEqualTypeOf<EngineFrame>();
    expectTypeOf(engine.frame.alpha).toEqualTypeOf<number>();
    expectTypeOf(engine.debug).toEqualTypeOf<boolean>();
    expectTypeOf(engine.logger).toEqualTypeOf<IGwenLogger>();
    expectTypeOf(logger).toEqualTypeOf<IGwenLogger>();
    expectTypeOf(engine.hooks).toEqualTypeOf<PluginHookBus>();
    expectTypeOf(engine.inject("errors")).toEqualTypeOf<EngineErrorBus>();
    expectTypeOf(engine.inject("memory")).toEqualTypeOf<EngineMemory>();

    expectTypeOf(engine.createEntity()).toEqualTypeOf<EntityId>();
    expectTypeOf(engine.destroyEntity(id)).toEqualTypeOf<boolean>();
    expectTypeOf(engine.isAlive(id)).toEqualTypeOf<boolean>();
    expectTypeOf(engine.addComponent(id, Actor, { hp: 3 })).toEqualTypeOf<void>();
    expectTypeOf(engine.getComponent(id, Actor)).toEqualTypeOf<
      Readonly<{ pos: { x: number; y: number }; hp: number; tag: string }> | undefined
    >();
    expectTypeOf(engine.hasComponent(id, Actor)).toEqualTypeOf<boolean>();
    expectTypeOf(engine.removeComponent(id, Actor)).toEqualTypeOf<boolean>();

    expectTypeOf(local.get(engine)).toEqualTypeOf<number>();
    expectTypeOf(local.peek(engine)).toEqualTypeOf<number | undefined>();

    expectTypeOf<GwenPluginEngine>().not.toHaveProperty("start");
    expectTypeOf<GwenPluginEngine>().not.toHaveProperty("loadWasmModule");

    try {
      await engine.advance(0);
    } catch (error) {
      if (error instanceof GwenPluginNotFoundError) {
        expectTypeOf(error).toEqualTypeOf<GwenPluginNotFoundError>();
      } else if (error instanceof GwenConfigError) {
        expectTypeOf(error).toEqualTypeOf<GwenConfigError>();
      }
    }
    expectTypeOf<"wasm:bridge">().not.toExtend<GwenServiceKey>();
  });

  it("the hook bus types callHook by event name", () => {
    expectTypeOf<PluginHookBus>().not.toBeAny();
    expectTypeOf(engine.hooks).not.toBeAny();
    expectTypeOf<PluginHookBus>().toExtend<GwenPluginEngine["hooks"]>();
    expectTypeOf(
      engine.hooks.callHook("engine:render", 0.5),
    ).toEqualTypeOf<Promise<unknown> | void>();
    expectTypeOf(engine.hooks.callHook("engine:init")).toEqualTypeOf<Promise<unknown> | void>();
    expectTypeOf(engine.hooks.callHook<"engine:render">).parameters.toEqualTypeOf<
      ["engine:render", number]
    >();
    expectTypeOf(engine.hooks.callHook<"engine:init">).parameters.toEqualTypeOf<["engine:init"]>();
    expectTypeOf<"engine:unknown">().not.toExtend<GwenRuntimeHookName>();
  });

  it("query verbs return the query result types", () => {
    expectTypeOf<Query<readonly [Body]>>().not.toBeAny();
    expectTypeOf<LiveQuery<number>>().not.toBeAny();
    const query = engine.createQuery([Actor]);
    expectTypeOf(query).toEqualTypeOf<Query<readonly [Body]>>();
    for (const chunk of query) {
      expectTypeOf(chunk).toEqualTypeOf<QueryChunk<readonly [Body]>>();
      expectTypeOf(chunk.get(Actor)).toEqualTypeOf<ChunkColumns<Body>>();
      expectTypeOf(chunk.get(Actor).hp).toEqualTypeOf<Float32Array>();
      expectTypeOf(chunk.entityId(0)).toEqualTypeOf<EntityId>();
      expectTypeOf(chunk.get<Body>).returns.toEqualTypeOf<ChunkColumns<Body>>();
      expectTypeOf(Other).not.toExtend<Body>();
    }
    expectTypeOf(query.each()).toEqualTypeOf<LiveQuery<EntityAccessor<readonly [Body]>>>();
    const live = engine.createLiveQuery([Actor]);
    expectTypeOf(live).toEqualTypeOf<LiveQuery<EntityAccessor<readonly [Body]>>>();
    for (const accessor of live) {
      expectTypeOf(accessor.id).toEqualTypeOf<EntityId>();
      expectTypeOf(accessor.get(Actor).hp).toEqualTypeOf<number>();
      expectTypeOf(accessor.get<Body>).returns.toEqualTypeOf<
        Readonly<{ pos: { x: number; y: number }; hp: number; tag: string }>
      >();
    }
  });
});
