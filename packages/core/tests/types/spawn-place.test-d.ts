/** `spawn` takes the props, then a `SpawnPlace`; a lone place only where the runtime reads one. */
import { expectTypeOf, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActor } from "../../src/actor/runtime/define-actor";
import type { ActorDefinition } from "../../src/actor/runtime/types";
import { useActor, usePrefab, type ActorHandle } from "../../src/actor/runtime/use-actor";
import { defineActorPool } from "../../src/actor/runtime/pool/define-actor-pool";
import { useActorPool } from "../../src/actor/runtime/pool/use-actor-pool";

const Pos = defineComponent({ name: "P3PlaceTypePos", schema: { x: Types.f32 } });
const Plain = definePrefab([Pos]);
const Dmg = definePrefab([Pos], { init: (p: { dmg: number }, set) => set(Pos, { x: p.dmg }) });

type Takes<H extends { spawn: (...args: never[]) => unknown }, A> =
  A extends Parameters<H["spawn"]> ? true : false;
type Lone = [{ at: [number, number] }];
type PoolTakes<H extends { acquire: (...args: never[]) => unknown }, A> =
  A extends Parameters<H["acquire"]> ? true : false;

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

it("acquire takes a place", () => {
  const unit = useActorPool(
    defineActorPool(
      defineActor(Plain, () => {}),
      { size: 1 },
    ),
  );
  const gun = useActorPool(
    defineActorPool(
      defineActor(Plain, (p: { dmg: number }) => p.dmg),
      { size: 1 },
    ),
  );
  unit.acquire();
  unit.acquire({ at: [3, 4] });
  gun.acquire({ dmg: 1 });
  gun.acquire({ dmg: 1 }, { at: [1, 2] });
  expectTypeOf<
    [
      PoolTakes<typeof unit, [{ hp: number }]>,
      PoolTakes<typeof unit, [...Lone, ...Lone]>,
      PoolTakes<typeof gun, Lone>,
      PoolTakes<typeof gun, []>,
      PoolTakes<typeof gun, [{ dmg: number }, { at: [number] }]>,
    ]
  >().toEqualTypeOf<[false, false, false, false, false]>();
});

it("bare init", () => {
  const Own = definePrefab([Pos], { init: (_, set) => set(Pos, { x: 1 }) });
  const Voided = definePrefab([Pos], { init: (_: void) => {} });
  const Derived = definePrefab([Own]);
  const own = useActor(defineActor(Own, () => {}));
  const voided = useActor(defineActor("p3-place-voided", Voided, () => {}));
  const derived = useActor(defineActor(Derived, () => {}));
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

it("optional param: a lone place is refused", () => {
  const unit = useActor(defineActor(Plain, () => {}));
  const gun = useActor(defineActor(Plain, (p?: { hp: number }) => p));
  const named = useActor(defineActor("p3f-opt-lone", Plain, (p?: { hp: number }) => p));
  unit.spawn({ at: [1, 2] });
  expectTypeOf<
    [Takes<typeof gun, Lone>, Takes<typeof named, Lone>, Takes<typeof unit, Lone>]
  >().toEqualTypeOf<[false, false, true]>();
});

it("optional param: empty, props and place calls compile", () => {
  const gun = useActor(defineActor(Plain, (p?: { hp: number }) => p));
  const named = useActor(defineActor("p3f-opt-calls", Plain, (p?: { hp: number }) => p));
  gun.spawn();
  gun.spawn({ hp: 1 });
  gun.spawn(undefined, { at: [1, 2] });
  named.spawn();
  named.spawn({ hp: 1 });
  named.spawn(undefined, { at: [1, 2] });
});

it("optional param: acquire follows the spawn rules", () => {
  const gun = useActorPool(
    defineActorPool(
      defineActor(Plain, (p?: { hp: number }) => p),
      { size: 1 },
    ),
  );
  gun.acquire();
  gun.acquire({ hp: 1 });
  gun.acquire(undefined, { at: [1, 2] });
  expectTypeOf<PoolTakes<typeof gun, Lone>>().toEqualTypeOf<false>();
});

it("default value: a lone place is refused", () => {
  const gun = useActor(defineActor(Plain, (p = 1) => p));
  const named = useActor(defineActor("p3f-default-lone", Plain, (p = 1) => p));
  gun.spawn(undefined, { at: [1, 2] });
  named.spawn(undefined, { at: [1, 2] });
  expectTypeOf<[Takes<typeof gun, Lone>, Takes<typeof named, Lone>]>().toEqualTypeOf<
    [false, false]
  >();
});

it("annotated definition: the factory return takes its type", () => {
  interface Api {
    kind: "a" | "b";
    go(n: number): void;
  }
  const unnamed: ActorDefinition<void, Api> = defineActor(Plain, () => ({
    kind: "a",
    go(n) {
      n.toFixed();
    },
  }));
  const named: ActorDefinition<void, Api> = defineActor("p3f-annotated", Plain, () => ({
    kind: "a",
    go(n) {
      n.toFixed();
    },
  }));
  expectTypeOf([unnamed, named]).toEqualTypeOf<ActorDefinition<void, Api>[]>();
});

it("two type arguments: they stay Props, then PublicAPI", () => {
  type Loose = ReturnType<typeof JSON.parse>;
  const loose = defineActor<{ hp: number }, Loose>(Plain, (p: { hp: number }) => p);
  const named = defineActor<void, Loose>("p3f-two-args", Plain, () => ({ a: 1 }));
  const maker = defineActor<void, () => void>(Plain, () => () => {});
  expectTypeOf(loose).toEqualTypeOf<ActorDefinition<{ hp: number }, Loose>>();
  expectTypeOf(named).toEqualTypeOf<ActorDefinition<void, Loose>>();
  expectTypeOf(maker).toEqualTypeOf<ActorDefinition<void, () => void>>();
});

interface Gun {
  go(n: number): void;
}
// `S` is `typeof defineActor<Gun>`: whether one of its overloads takes `F` as the factory.
type Unnamed<S, F> = S extends (prefab: typeof Plain, factory: F) => unknown ? true : false;
type Named<S, F> = S extends (name: string, prefab: typeof Plain, factory: F) => unknown
  ? true
  : false;

it("one type argument: the API is PublicAPI, the props are void", () => {
  const unnamed = defineActor<Gun>(Plain, () => ({
    go(n) {
      n.toFixed();
    },
  }));
  const named = defineActor<Gun>("p3f-one-arg", Plain, () => ({
    go(n) {
      n.toFixed();
    },
  }));
  expectTypeOf<[typeof unnamed, typeof named]>().toEqualTypeOf<
    [ActorDefinition<void, Gun>, ActorDefinition<void, Gun>]
  >();
});

it("one type argument: spawn takes nothing or a place", () => {
  const unnamed = useActor(defineActor<Gun>(Plain, () => ({ go() {} })));
  const named = useActor(defineActor<Gun>("p3f-one-arg-spawn", Plain, () => ({ go() {} })));
  unnamed.spawn();
  unnamed.spawn({ at: [1, 2] });
  named.spawn();
  named.spawn({ at: [1, 2] });
  expectTypeOf<
    [Takes<typeof unnamed, [{ hp: number }]>, Takes<typeof named, [{ hp: number }]>]
  >().toEqualTypeOf<[false, false]>();
});

it("one type argument: a factory that returns another type is refused", () => {
  type One = typeof defineActor<Gun>;
  expectTypeOf<
    [
      Unnamed<One, () => Gun>,
      Named<One, () => Gun>,
      Unnamed<One, () => number>,
      Named<One, () => number>,
    ]
  >().toEqualTypeOf<[true, true, false, false]>();
});

it("one type argument: an optional or default parameter keeps void props", () => {
  // Known rest: refusing them would change the messages of calls without a type argument.
  type Rest = ActorDefinition<void, { hit(): void }>;
  const hit = { hit() {} };
  const opt = defineActor<{ hit(): void }>(Plain, (p?: { hp: number }) => (p ? hit : hit));
  const namedOpt = defineActor<{ hit(): void }>("p3f-rest-opt", Plain, (p?: { hp: number }) =>
    p ? hit : hit,
  );
  const annotated = defineActor<{ hit(): void }>(Plain, (p: number = 1) => (p ? hit : hit));
  const namedAnnotated = defineActor<{ hit(): void }>(
    "p3f-rest-annotated",
    Plain,
    (p: number = 1) => (p ? hit : hit),
  );
  const fallback = defineActor<{ hit(): void }>(Plain, (p = 1) => (p ? hit : hit));
  const namedFallback = defineActor<{ hit(): void }>("p3f-rest-default", Plain, (p = 1) =>
    p ? hit : hit,
  );
  expectTypeOf(opt).toEqualTypeOf<Rest>();
  expectTypeOf(namedOpt).toEqualTypeOf<Rest>();
  expectTypeOf(annotated).toEqualTypeOf<Rest>();
  expectTypeOf(namedAnnotated).toEqualTypeOf<Rest>();
  expectTypeOf(fallback).toEqualTypeOf<Rest>();
  expectTypeOf(namedFallback).toEqualTypeOf<Rest>();
});

it("two type arguments: never as PublicAPI keeps Props first", () => {
  type Hp = { hp: number };
  const boom = (): never => {
    throw new Error("p3f-never");
  };
  const unnamed = defineActor<Hp, never>(Plain, boom);
  const named = defineActor<Hp, never>("p3f-never", Plain, boom);
  const reads = defineActor<Hp, never>(Plain, (p) => {
    throw new Error(`${p.hp}`);
  });
  expectTypeOf<[typeof unnamed, typeof named, typeof reads]>().toEqualTypeOf<
    [ActorDefinition<Hp, never>, ActorDefinition<Hp, never>, ActorDefinition<Hp, never>]
  >();
});
