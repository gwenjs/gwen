import { expectTypeOf, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/engine/engine-api";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { useActor } from "../../src/actor/runtime/use-actor";
import { defineSystem, onUpdate } from "../../src/system/runtime/define-system";
import { useComponent, type ComponentHandle } from "../../src/system/runtime/use-component";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
});

const prefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

// The setup of a real `defineSystem` and the factory of a real `defineActor` each read `Position`
// through `useComponent`. This file only type checks: neither one runs.
const systemSetup = (id: EntityId) => {
  const handle = useComponent(id, Position);
  onUpdate(() => void handle.x);
  return handle;
};
const reader = defineSystem("reader", systemSetup);

const actorFactory = () => {
  const handle = useComponent(Position);
  return { handle };
};
const mover = defineActor(prefab, actorFactory);

it("useComponent reads the same type in a system and in an actor", () => {
  expectTypeOf(reader).toBeFunction();
  const actorHandle = useActor(mover).handle;
  expectTypeOf(actorHandle).toEqualTypeOf<ReturnType<typeof systemSetup>>();
  expectTypeOf(actorHandle).toEqualTypeOf<ComponentHandle<typeof Position>>();
});
