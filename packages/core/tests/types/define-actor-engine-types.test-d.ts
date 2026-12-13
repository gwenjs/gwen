import { describe, expectTypeOf, it } from "vitest";
import type { GwenPluginEngine } from "@gwenjs/schema";

import type { ActorInstance } from "../../src/actor/runtime/types";
import {
  actorIdentityFor,
  actorTablesFor,
  type ActorContext,
  type DefinitionInstances,
} from "../../src/actor/runtime/define-actor";
import type { EntityId } from "../../src/engine/engine-api";
import type { GwenEngine } from "../../src/engine/types/engine";
import type { GwenEngineInstanceFacet } from "../../src/engine/types/engine";

describe("define-actor engine types", () => {
  it("actorTablesFor takes the plugin engine", () => {
    expectTypeOf(actorTablesFor).parameter(0).toEqualTypeOf<GwenPluginEngine>();
  });

  it("actorIdentityFor takes the plugin engine", () => {
    expectTypeOf(actorIdentityFor).parameter(0).toEqualTypeOf<GwenPluginEngine>();
  });

  it("DefinitionInstances keys its engines by the instance facet", () => {
    type Args = ConstructorParameters<typeof DefinitionInstances<unknown>>;
    expectTypeOf<Args[0]>().toEqualTypeOf<
      WeakMap<GwenEngineInstanceFacet, Map<EntityId, ActorInstance<unknown>>>
    >();
    expectTypeOf<Args[1]>().toEqualTypeOf<Set<GwenEngineInstanceFacet>>();
  });

  it("ActorContext hands the scope engine, which is a GwenEngine", () => {
    expectTypeOf<ActorContext["engine"]>().toExtend<GwenEngine>();
  });
});
