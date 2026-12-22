/**
 * The prefab spawn contract lives in `@gwenjs/schema`. Core uses the same types, so a plugin that
 * depends on schema alone sees the type game code sees.
 */
import { expectTypeOf, it } from "vitest";

import type {
  ComponentDef,
  PrefabDefinition as SchemaPrefabDefinition,
  PrefabEntries as SchemaPrefabEntries,
  PrefabInit as SchemaPrefabInit,
  PrefabSetter as SchemaPrefabSetter,
  SpawnParent,
  SpawnPlace,
} from "@gwenjs/schema";

import type { PrefabInit, PrefabSetter } from "../../src/actor/index";
import type {
  PrefabDefinition,
  PrefabEntries,
  PrefabOptions,
} from "../../src/actor/runtime/define-prefab";
import type { PlaceOptions } from "../../src/actor/runtime/place";
import type { PlaceHandle } from "../../src/actor/runtime/types";
import { defineComponent, Types } from "../../src/schema";

const Pos = defineComponent({ name: "PcPos", schema: { x: Types.f32, y: Types.f32 } });
const Hp = defineComponent({ name: "PcHp", schema: { hp: Types.f32 } });

type Defs = readonly [typeof Pos, typeof Hp];

it("core PrefabSetter is the schema PrefabSetter", () => {
  expectTypeOf<PrefabSetter<typeof Pos>>().toEqualTypeOf<SchemaPrefabSetter<typeof Pos>>();
  expectTypeOf<PrefabSetter<typeof Pos | typeof Hp>>().toEqualTypeOf<
    SchemaPrefabSetter<typeof Pos | typeof Hp>
  >();
});

it("core PrefabInit is the schema PrefabInit", () => {
  // The `init` option of `definePrefab` is typed by it.
  expectTypeOf<NonNullable<PrefabOptions<{ x: number }, typeof Pos>["init"]>>().toEqualTypeOf<
    SchemaPrefabInit<{ x: number }, typeof Pos>
  >();
  expectTypeOf<NonNullable<PrefabOptions<void, typeof Pos>["init"]>>().toEqualTypeOf<
    SchemaPrefabInit<void, typeof Pos>
  >();
});

it("core PrefabDefinition is the schema PrefabDefinition and stays an AnyPrefab", () => {
  expectTypeOf<PrefabDefinition<Defs>>().toEqualTypeOf<SchemaPrefabDefinition<Defs>>();
  expectTypeOf<PrefabDefinition<Defs, { x: number }>>().toEqualTypeOf<
    SchemaPrefabDefinition<Defs, { x: number }>
  >();
  expectTypeOf<PrefabDefinition<Defs, { x: number }>>().toExtend<
    SchemaPrefabDefinition<readonly ComponentDef[], unknown>
  >();
  expectTypeOf<PrefabDefinition<Defs>>().toExtend<
    SchemaPrefabDefinition<readonly ComponentDef[], unknown>
  >();
  // A prefab without `init` is valid.
  const bare: SchemaPrefabDefinition<Defs> = {
    __prefabName__: "bare",
    components: [
      { def: Pos, defaults: {} },
      { def: Hp, defaults: {} },
    ],
  };
  expectTypeOf(bare).toExtend<PrefabDefinition<Defs>>();
});

it("core PrefabEntries is the schema PrefabEntries", () => {
  expectTypeOf<PrefabEntries<Defs>>().toEqualTypeOf<SchemaPrefabEntries<Defs>>();
  expectTypeOf<PrefabEntries<readonly []>>().toEqualTypeOf<SchemaPrefabEntries<readonly []>>();
});

it("SpawnPlace accepts every PlaceOptions object minus props", () => {
  type Rest = Omit<PlaceOptions<{ x: number }>, "parent" | "props">;
  expectTypeOf<Rest>().toExtend<SpawnPlace>();
  // `parent` is kept: a PlaceOptions with a parent handle is a SpawnPlace.
  expectTypeOf<Omit<PlaceOptions<{ x: number }>, "props">>().toExtend<SpawnPlace>();
  expectTypeOf<PlaceHandle<unknown>>().toExtend<SpawnParent>();
  expectTypeOf<Omit<SpawnPlace, "parent">>().toExtend<Rest>();
  // PlaceOptions derives from SpawnPlace: the two agree both ways.
  type Derived = Omit<SpawnPlace, "parent"> & {
    parent?: PlaceHandle<unknown>;
    props?: { x: number };
  };
  expectTypeOf<PlaceOptions<{ x: number }>>().toExtend<Derived>();
  expectTypeOf<Derived>().toExtend<PlaceOptions<{ x: number }>>();
});

it("PrefabInit from the actor entry is the schema PrefabInit", () => {
  expectTypeOf<PrefabInit<{ x: number }, typeof Pos>>().toEqualTypeOf<
    SchemaPrefabInit<{ x: number }, typeof Pos>
  >();
});
