import { expectTypeOf, it } from "vitest";
import { defineActor } from "#gwen/actor";
import type { Vec2, Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type {
  ActorTarget,
  BodyCollider,
  ColliderSheet,
  Dim,
  Hit,
  PhysicsGroup,
  Side,
  TouchEvents,
} from "../../src/index.js";

/** What `useColliders` returns, as gwen#2456 and gwen#2457 write it. */
type ColliderPartHandle<Name extends string, D extends Dim> = BodyCollider & {
  readonly name: Name;
} & TouchEvents<Name, D>;

type ColliderBody<Name extends string, D extends Dim> = {
  readonly [K in Name]: ColliderPartHandle<K, D>;
} & TouchEvents<Name, D> & {
    touching(target: PhysicsGroup): readonly (EntityId | undefined)[];
    touching<API>(target: ActorTarget<API>): readonly API[];
  };

declare function createColliderBody<Name extends string, D extends Dim>(
  sheet: ColliderSheet<Name, D>,
): ColliderBody<Name, D>;

declare const sheet: ColliderSheet<"torso" | "sword", "2d">;
declare const group: PhysicsGroup;
/** A simple collider: it has no part name. */
declare const simple: TouchEvents<undefined, "2d">;

const body = createColliderBody(sheet);

const Slime = defineActor(() => ({ hurt: (): void => {} }));
type SlimeApi = { hurt: () => void };

it("front and back exist in 3D only", () => {
  expectTypeOf<Side<"2d">>().toEqualTypeOf<"top" | "bottom" | "left" | "right">();
  expectTypeOf<Side<"3d">>().toEqualTypeOf<
    "top" | "bottom" | "left" | "right" | "front" | "back"
  >();
  expectTypeOf<Hit<"torso", "2d">["side"]>().toEqualTypeOf<Side<"2d">>();
  expectTypeOf<Hit<"torso", "3d">["side"]>().toEqualTypeOf<Side<"3d">>();
});

it("a hit has normal z in 3D only", () => {
  type Flat = Hit<"torso", "2d">;
  type Deep = Hit<"torso", "3d">;

  expectTypeOf<Flat["normal"]>().toEqualTypeOf<Readonly<Vec2>>();
  expectTypeOf<Flat["point"]>().toEqualTypeOf<Readonly<Vec2>>();
  expectTypeOf<Flat["velocity"]>().toEqualTypeOf<Readonly<Vec2>>();
  expectTypeOf<Deep["normal"]>().toEqualTypeOf<Readonly<Vec3>>();
  expectTypeOf<Deep["point"]>().toEqualTypeOf<Readonly<Vec3>>();
  expectTypeOf<Deep["velocity"]>().toEqualTypeOf<Readonly<Vec3>>();
  expectTypeOf<Flat["speed"]>().toEqualTypeOf<number>();
  expectTypeOf<Flat["sensor"]>().toEqualTypeOf<boolean>();
  expectTypeOf<Flat["entity"]>().toEqualTypeOf<EntityId | undefined>();
  expectTypeOf<Flat["otherPart"]>().toEqualTypeOf<string | undefined>();
  expectTypeOf<Flat["group"]>().toEqualTypeOf<PhysicsGroup | undefined>();
});

it("a hit with no part name has part undefined", () => {
  simple.onTouch(group, (_other, hit) => {
    expectTypeOf(hit.part).toEqualTypeOf<undefined>();
  });
  body.onTouch(group, (_other, hit) => {
    expectTypeOf(hit.part).toEqualTypeOf<"torso" | "sword">();
  });
  body.sword.onTouch(group, (_other, hit) => {
    expectTypeOf(hit.part).toEqualTypeOf<"sword">();
  });
});

it("a group listener may get no entity", () => {
  body.onTouch(group, (other) => {
    expectTypeOf(other).toEqualTypeOf<EntityId | undefined>();
  });
  body.onLeave(group, (other) => {
    expectTypeOf(other).toEqualTypeOf<EntityId | undefined>();
  });
});

it("an actor target gives its public API", () => {
  expectTypeOf(Slime).toExtend<ActorTarget<SlimeApi>>();
  body.onTouch(Slime, (slime) => {
    expectTypeOf(slime).toEqualTypeOf<SlimeApi>();
  });
  body.sword.onLeave(Slime, (slime) => {
    expectTypeOf(slime).toEqualTypeOf<SlimeApi>();
  });
  expectTypeOf(body.touching(Slime)).toEqualTypeOf<readonly SlimeApi[]>();
});
