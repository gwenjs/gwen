/**
 * The arguments of `ActorHandle.spawn` and `PrefabHandle.spawn`: the props, then an optional
 * `SpawnPlace`. A lone place type-checks only where the runtime reads it as a place.
 */
import { expectTypeOf, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { useActor, usePrefab, type ActorHandle } from "../../src/actor/runtime/use-actor";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";

const Pos = defineComponent({ name: "P3PlaceTypePos", schema: { x: Types.f32 } });
const Plain = definePrefab([Pos]);
const Dmg = definePrefab([Pos], { init: (p: { dmg: number }, set) => set(Pos, { x: p.dmg }) });

/** `true` when the `spawn` of `H` takes the arguments `A`. */
type Takes<H extends { spawn: (...args: never[]) => unknown }, A> =
  A extends Parameters<H["spawn"]> ? true : false;
type Lone = [{ at: [number, number] }];

it("misuses", () => {
  const unit = useActor(defineActor(Plain, () => {}));
  const gun = useActor(defineActor(Plain, (p: { dmg: number }) => p.dmg));
  const [plain, dmg] = [usePrefab(Plain), usePrefab(Dmg)];
  unit.spawn({ at: [3, 4] });
  plain.spawn({ at: [3, 4] });
  gun.spawn({ dmg: 1 }, { at: [1, 2] });
  dmg.spawn({ dmg: 1 }, { at: [1, 2] });

  expectTypeOf<
    [
      Takes<typeof unit, [{ hp: number }]>,
      Takes<typeof unit, [...Lone, ...Lone]>,
      Takes<typeof gun, Lone>,
      Takes<typeof gun, []>,
      Takes<typeof gun, [{ dmg: number }, { at: [number] }]>,
      Takes<typeof plain, [{ hp: number }]>,
      Takes<typeof dmg, Lone>,
    ]
  >().toEqualTypeOf<[false, false, false, false, false, false, false]>();

  // Props of type `any`, as parsed level data has.
  const loose = (handle: ActorHandle<ReturnType<typeof JSON.parse>, void>): void => {
    handle.spawn({ hp: 1 });
    handle.spawn({ hp: 1 }, { at: [1, 2] });
    handle.spawn();
  };
  expectTypeOf(loose).toBeFunction();
});

it("bare init", () => {
  const Own = definePrefab([Pos], { init: (_, set) => set(Pos, { x: 1 }) });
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
  derived.spawn(undefined, { at: [1, 2] });
  usePrefab(Own).spawn();
  usePrefab(Derived).spawn(undefined, { at: [1, 2] });
  const actor = defineActor(Own, () => {});
  actor._plugin.spawn();
  useActorPool(defineActorPool(actor, { size: 1 })).acquire();

  // Props that may be `undefined` are still props.
  const maybe = useActor(defineActor(Plain, (p: { x: number } | undefined) => p));
  const Maybe = definePrefab([Pos], { init: (_: { x: number } | undefined) => {} });
  const maybeInit = usePrefab(Maybe);
  maybe.spawn();
  maybe.spawn({ x: 1 }, { at: [1, 2] });
  maybeInit.spawn(undefined, { at: [1, 2] });

  const ownPrefab = usePrefab(Own);
  expectTypeOf<
    [
      Takes<typeof own, Lone>,
      Takes<typeof voided, Lone>,
      Takes<typeof derived, Lone>,
      Takes<typeof ownPrefab, Lone>,
      Takes<typeof maybe, Lone>,
      Takes<typeof maybeInit, Lone>,
    ]
  >().toEqualTypeOf<[false, false, false, false, false, false]>();

  // A bare base asks for no prop: typed own and base props are kept, and required.
  const overBare = usePrefab(definePrefab([Own], { init: (_: { x: number }) => {} }));
  const bothBases = usePrefab(definePrefab([Own, Dmg]));
  expectTypeOf(overBare.spawn).toBeCallableWith({ x: 1 }, { at: [1, 2] });
  expectTypeOf(bothBases.spawn).toBeCallableWith({ dmg: 1 }, { at: [1, 2] });
  expectTypeOf<[Takes<typeof overBare, []>, Takes<typeof bothBases, []>]>().toEqualTypeOf<
    [false, false]
  >();
});

it("export", () => {
  const core: import("../../src/index").SpawnPlace = { at: [1, 2] };
  const actor: import("../../src/actor/index").SpawnPlace = core;
  expectTypeOf(actor).toEqualTypeOf<import("@gwenjs/schema").SpawnPlace>();
  useActor(defineActor(Plain, () => {})).spawn(actor);
});
