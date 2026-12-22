/**
 * The arguments of `ActorHandle.spawn` and `PrefabHandle.spawn`: the props, then an optional
 * `SpawnPlace`. A lone place type-checks only where the runtime reads it as a place.
 */
import { expectTypeOf, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { useActor, usePrefab } from "../../src/actor/runtime/use-actor";
import type { ActorHandle } from "../../src/actor/runtime/use-actor";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";

const Pos = defineComponent({ name: "P3PlaceTypePos", schema: { x: Types.f32 } });
const Plain = definePrefab([Pos]);
const Dmg = definePrefab([Pos], {
  init: (p: { dmg: number }, set) => {
    set(Pos, { x: p.dmg });
  },
});

it("misuses", () => {
  const unit = useActor(defineActor(Plain, () => {}));
  const gun = useActor(defineActor(Plain, (p: { dmg: number }) => p.dmg));
  unit.spawn({ at: [3, 4] });
  usePrefab(Plain).spawn({ at: [3, 4] });
  gun.spawn({ dmg: 1 }, { at: [1, 2] });
  usePrefab(Dmg).spawn({ dmg: 1 }, { at: [1, 2] });

  // @ts-expect-error 1: a void actor takes no props
  unit.spawn({ hp: 1 });
  // @ts-expect-error 2: a void actor takes one place
  unit.spawn({ at: [1, 2] }, { at: [1, 2] });
  // @ts-expect-error 3: a lone place is not the props
  gun.spawn({ at: [1, 2] });
  // @ts-expect-error 4: the props are required
  gun.spawn();
  // @ts-expect-error 5: `at` is a tuple of 2 or 3 numbers
  gun.spawn({ dmg: 1 }, { at: [1] });

  // @ts-expect-error a void prefab takes no props
  usePrefab(Plain).spawn({ hp: 1 });
  // @ts-expect-error a lone place is not the props of `init`
  usePrefab(Dmg).spawn({ at: [1, 2] });

  const loose = (handle: ActorHandle<any, void>): void => {
    handle.spawn({ hp: 1 });
    handle.spawn({ hp: 1 }, { at: [1, 2] });
    handle.spawn();
  };
  expectTypeOf(loose).toBeFunction();
});

it("bare init", () => {
  const Own = definePrefab([Pos], {
    init: (_, set) => {
      set(Pos, { x: 1 });
    },
  });
  const Voided = definePrefab([Pos], { init: (_: void) => {} });
  const Derived = definePrefab([Own]);
  const own = useActor(defineActor(Own, () => {}));
  const voided = useActor(defineActor("p3-place-voided", Voided, () => {}));
  const derived = useActor(defineActor(Derived, () => {}));

  // Each keeps its zero-argument calls, and takes a place after `undefined`.
  own.spawn();
  own.spawn(undefined, { at: [1, 2] });
  own.spawnOnce();
  voided.spawn();
  voided.spawn(undefined, { at: [1, 2] });
  derived.spawn();
  derived.spawn(undefined, { at: [1, 2] });
  usePrefab(Own).spawn();
  usePrefab(Derived).spawn(undefined, { at: [1, 2] });
  const actor = defineActor(Own, () => {});
  actor._plugin.spawn();
  useActorPool(defineActorPool(actor, { size: 1 })).acquire();

  // @ts-expect-error a lone place would be read as the props of `init`
  own.spawn({ at: [1, 2] });
  // @ts-expect-error `init: (_: void)` too
  voided.spawn({ at: [1, 2] });
  // @ts-expect-error the `init` of a base too
  derived.spawn({ at: [1, 2] });
  // @ts-expect-error on a prefab handle too
  usePrefab(Own).spawn({ at: [1, 2] });

  // Props that may be `undefined` are still props.
  const maybe = useActor(defineActor(Plain, (p: { x: number } | undefined) => p));
  const Maybe = definePrefab([Pos], { init: (_: { x: number } | undefined) => {} });
  maybe.spawn();
  maybe.spawn({ x: 1 }, { at: [1, 2] });
  usePrefab(Maybe).spawn(undefined, { at: [1, 2] });
  // @ts-expect-error a lone place is not the props of the factory
  maybe.spawn({ at: [1, 2] });
  // @ts-expect-error a lone place is not the props of `init`
  usePrefab(Maybe).spawn({ at: [1, 2] });

  // A bare base asks for no prop: typed own and base props are kept.
  const OverBare = definePrefab([Own], { init: (_: { x: number }) => {} });
  const BothBases = definePrefab([Own, Dmg]);
  expectTypeOf(usePrefab(OverBare).spawn).toBeCallableWith({ x: 1 }, { at: [1, 2] });
  expectTypeOf(usePrefab(BothBases).spawn).toBeCallableWith({ dmg: 1 }, { at: [1, 2] });
  // @ts-expect-error the typed own props are required
  usePrefab(OverBare).spawn();
  // @ts-expect-error the typed base props are required
  usePrefab(BothBases).spawn();

  // @ts-expect-error `definePrefab` refuses an unknown option
  definePrefab([Pos], { init: (_: void) => {}, unknownOption: 1 });
});

it("export", () => {
  const core: import("../../src/index").SpawnPlace = { at: [1, 2] };
  const actor: import("../../src/actor/index").SpawnPlace = core;
  expectTypeOf(actor).toEqualTypeOf<import("@gwenjs/schema").SpawnPlace>();
  useActor(defineActor(Plain, () => {})).spawn(actor);
});
