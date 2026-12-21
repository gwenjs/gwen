import { expectTypeOf, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import type { ActorHandle } from "../../src/actor/runtime/use-actor";
import type { ActorDefinition } from "../../src/actor/runtime/types";

const Pos = defineComponent({ name: "TypeInitPos", schema: { x: Types.f32 }, defaults: { x: 0 } });
const Other = defineComponent({ name: "TypeInitOther", schema: { o: Types.f32 } });

/** The arguments of `spawn` for an actor definition. */
type SpawnArgs<D> =
  D extends ActorDefinition<infer P, infer A> ? Parameters<ActorHandle<P, A>["spawn"]> : never;

it("props are inferred, Props void keeps 0-arg spawn", () => {
  const WithInit = definePrefab([Pos], {
    init: (p: { x: number }, set) => {
      set(Pos, { x: p.x });
      // @ts-expect-error a component the prefab does not hold is refused
      set(Other, { o: 1 });
    },
  });
  const unnamed = defineActor(WithInit, (props) => {
    expectTypeOf(props).toEqualTypeOf<{ x: number }>();
  });
  const named = defineActor("type-init-named", WithInit, (props) => {
    expectTypeOf(props).toEqualTypeOf<{ x: number }>();
  });
  const plain = defineActor(definePrefab([Pos]), () => {});

  expectTypeOf<SpawnArgs<typeof unnamed>>().toEqualTypeOf<[props: { x: number }]>();
  expectTypeOf<SpawnArgs<typeof named>>().toEqualTypeOf<[props: { x: number }]>();
  expectTypeOf<SpawnArgs<typeof plain>>().toEqualTypeOf<[]>();
});
