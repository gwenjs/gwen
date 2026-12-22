/**
 * The six prefab spawn contract types of `@gwenjs/schema`: the entry exports them, with their shape.
 */
import { expectTypeOf, it } from "vitest";

import type {
  ComponentDef,
  ComponentDefinition,
  EntityId,
  PrefabDefinition,
  PrefabEntries,
  PrefabInit,
  PrefabSetter,
  SpawnParent,
  SpawnPlace,
  Types,
} from "../../src/index";

type ScPos = ComponentDefinition<{ x: typeof Types.f32; y: typeof Types.f32 }, "ScPos">;

it("schema exports the six prefab contract types", () => {
  expectTypeOf<SpawnParent>().toEqualTypeOf<{ readonly entityId: EntityId }>();
  expectTypeOf<SpawnPlace>().toEqualTypeOf<{
    at?: [number, number] | [number, number, number];
    rotation?: number;
    scale?: number | [number, number];
    parent?: SpawnParent;
  }>();
  expectTypeOf<PrefabEntries<readonly [ScPos]>>().toEqualTypeOf<
    readonly [{ def: ScPos; defaults: Partial<{ x: number; y: number }> }]
  >();
  expectTypeOf<PrefabInit<{ n: number }, ScPos>>().toEqualTypeOf<
    (props: { n: number }, set: PrefabSetter<ScPos>) => void
  >();
  expectTypeOf<PrefabDefinition<readonly [ScPos]>["components"]>().toEqualTypeOf<
    PrefabEntries<readonly [ScPos]>
  >();
  expectTypeOf<PrefabDefinition<readonly [ScPos], { n: number }>>().toExtend<
    PrefabDefinition<readonly ComponentDef[], unknown>
  >();
});

it("the prefab setters declare row", () => {
  type Init = NonNullable<PrefabDefinition<readonly [ScPos], { n: number }>["init"]>;
  expectTypeOf<PrefabSetter<ScPos>>().toHaveProperty("row");
  expectTypeOf<Parameters<Init>[1]>().toHaveProperty("row");
});
