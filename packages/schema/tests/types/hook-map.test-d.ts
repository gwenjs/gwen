import { describe, expectTypeOf, it } from "vitest";
import type {
  EngineErrorPayload,
  EngineStateChangePayload,
  EntityId,
  GwenRuntimeHooks,
  PluginErrorContext,
  PluginErrorEvent,
} from "@gwenjs/schema";

describe("hook map", () => {
  it("GwenRuntimeHooks lists the core engine hooks with their payloads", () => {
    expectTypeOf<GwenRuntimeHooks["engine:state-change"]>().parameters.toEqualTypeOf<
      [EngineStateChangePayload]
    >();
    expectTypeOf<GwenRuntimeHooks["entity:spawn"]>().parameters.toEqualTypeOf<[EntityId]>();
    expectTypeOf<GwenRuntimeHooks["engine:render"]>().parameters.toEqualTypeOf<[number]>();
    expectTypeOf<GwenRuntimeHooks["engine:error"]>().parameters.toEqualTypeOf<
      [EngineErrorPayload]
    >();
  });

  it("plugin:error receives a PluginErrorEvent", () => {
    expectTypeOf<GwenRuntimeHooks["plugin:error"]>().parameters.toEqualTypeOf<[PluginErrorEvent]>();
    expectTypeOf<PluginErrorEvent["phase"]>().toEqualTypeOf<PluginErrorContext["phase"]>();
  });
});
