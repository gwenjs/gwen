/**
 * An actor factory may ask for more props than its prefab gives (I4): the prefab props are the
 * floor, the factory props the spawn type.
 */
import { expectTypeOf, it } from "vitest";
import type { SpawnPlace } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/schema";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { useActor } from "../../src/actor/runtime/use-actor";
import type { ActorDefinition } from "../../src/actor/runtime/types";

const Pos = defineComponent({ name: "P3I4Pos", schema: { x: Types.f32, y: Types.f32 } });

interface BulletP {
  x: number;
  y: number;
}

const Bullet = definePrefab([Pos], {
  init: (p: BulletP, set) => {
    set(Pos, { x: p.x, y: p.y });
  },
});

it("I4 an actor factory may take more props than its prefab", () => {
  type Wide = BulletP & { onHit: () => void };
  const Shot = defineActor(Bullet, (props: Wide) => props.onHit);
  expectTypeOf(Shot).toEqualTypeOf<ActorDefinition<Wide, () => void>>();
  const named = defineActor("p3-i4-named", Bullet, (props: Wide) => props.onHit);
  expectTypeOf(named).toEqualTypeOf<ActorDefinition<Wide, () => void>>();
  expectTypeOf(useActor(Shot).spawn).parameters.toEqualTypeOf<[props: Wide, place?: SpawnPlace]>();
  const inferred = defineActor(Bullet, (props) => props.x);
  expectTypeOf(inferred).toEqualTypeOf<ActorDefinition<BulletP, number>>();
});
