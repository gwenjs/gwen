import { expectTypeOf, it } from "vitest";
import type {
  BodyCollider,
  ColliderPart,
  ColliderParts,
  ColliderSheet,
  Dim,
  ReservedPartName,
} from "../../src/index.js";

/** The signature of gwen#2456. */
declare function createColliderSheet<const Name extends string, D extends Dim>(
  parts: ColliderParts<Name, D>,
): ColliderSheet<Name, D>;

/** The adapter of gwen#2456, its `add` only. */
interface ColliderBodyAdapter<D extends Dim> {
  add(part: ColliderPart<D>): BodyCollider;
}

// The same call with the dimension fixed, as `defineColliders`. It is `false` when the first
// signature refuses the sheet. Write each sheet in the call: TypeScript tries the overloads with
// the subtype relation first, where a variable that leaves an optional field out fits only `object`.
declare function accepts2d<const Name extends string>(parts: ColliderParts<Name, "2d">): true;
declare function accepts2d(parts: object): false;
declare function accepts3d<const Name extends string>(parts: ColliderParts<Name, "3d">): true;
declare function accepts3d(parts: object): false;

const box = { w: 30, h: 40 };

it("a part the sheet does not have is refused", () => {
  const sheet = createColliderSheet({ torso: box, feet: box });

  expectTypeOf(sheet.parts).toHaveProperty("torso");
  expectTypeOf(sheet.parts).not.toHaveProperty("sword");
});

it("a part cannot take the name of a member", () => {
  expectTypeOf<ReservedPartName>().toEqualTypeOf<
    "onTouch" | "onLeave" | "touching" | "flipX" | "fits" | "follow"
  >();
  expectTypeOf(
    accepts2d({ torso: { w: 30, h: 40 }, feet: { w: 30, h: 40 } }),
  ).toEqualTypeOf<true>();
  expectTypeOf(
    accepts2d({ torso: { w: 30, h: 40 }, onTouch: { w: 30, h: 40 } }),
  ).toEqualTypeOf<false>();
  expectTypeOf(
    accepts2d({ torso: { w: 30, h: 40 }, onLeave: { w: 30, h: 40 } }),
  ).toEqualTypeOf<false>();
  expectTypeOf(
    accepts2d({ torso: { w: 30, h: 40 }, touching: { w: 30, h: 40 } }),
  ).toEqualTypeOf<false>();
  expectTypeOf(
    accepts2d({ torso: { w: 30, h: 40 }, flipX: { w: 30, h: 40 } }),
  ).toEqualTypeOf<false>();
  expectTypeOf(
    accepts2d({ torso: { w: 30, h: 40 }, fits: { w: 30, h: 40 } }),
  ).toEqualTypeOf<false>();
  expectTypeOf(
    accepts2d({ torso: { w: 30, h: 40 }, follow: { w: 30, h: 40 } }),
  ).toEqualTypeOf<false>();
});

it("the names of a sheet come from its parts", () => {
  const sheet = createColliderSheet({ torso: box, feet: { radius: 4 } });

  expectTypeOf<keyof typeof sheet.parts>().toEqualTypeOf<"torso" | "feet">();
  expectTypeOf(sheet.order).toEqualTypeOf<readonly ("torso" | "feet")[]>();

  // Compiles only when `sheet.parts[name]` is a part for a generic name.
  const build = <Name extends string, D extends Dim>(
    generic: ColliderSheet<Name, D>,
    adapter: ColliderBodyAdapter<D>,
  ): BodyCollider[] => generic.order.map((name) => adapter.add(generic.parts[name]));
  expectTypeOf(build<"torso", "2d">).returns.toEqualTypeOf<BodyCollider[]>();
});

it("a box with a radius is refused", () => {
  expectTypeOf(accepts2d({ p: { w: 30, h: 40, enabled: false } })).toEqualTypeOf<true>();
  expectTypeOf(accepts2d({ p: { radius: 4, enabled: false } })).toEqualTypeOf<true>();
  expectTypeOf(accepts2d({ p: { radius: 4, height: 20, enabled: false } })).toEqualTypeOf<true>();
  expectTypeOf(accepts3d({ p: { w: 30, h: 40, d: 10 } })).toEqualTypeOf<true>();
  expectTypeOf(accepts3d({ p: { radius: 4 } })).toEqualTypeOf<true>();
  expectTypeOf(accepts3d({ p: { radius: 4, height: 20 } })).toEqualTypeOf<true>();

  expectTypeOf(accepts2d({ p: { w: 30, h: 40, radius: 4 } })).toEqualTypeOf<false>();
  expectTypeOf(accepts2d({ p: { radius: 4, w: 30 } })).toEqualTypeOf<false>();
  expectTypeOf(accepts2d({ p: { w: 30, h: 40, d: 10 } })).toEqualTypeOf<false>();
  expectTypeOf(accepts2d({ p: { w: 30, h: 40, height: 20 } })).toEqualTypeOf<false>();
  expectTypeOf(accepts2d({ p: { radius: 4, height: 20, w: 30 } })).toEqualTypeOf<false>();

  // A value held in a variable gets no excess property check: only the fields of a part refuse it.
  type Flat = ColliderPart<"2d">;
  expectTypeOf<{ w: number; h: number; radius: number }>().not.toExtend<Flat>();
  expectTypeOf<{ w: number; h: number; height: number }>().not.toExtend<Flat>();
  expectTypeOf<{ radius: number; w: number }>().not.toExtend<Flat>();
  expectTypeOf<{ radius: number; h: number }>().not.toExtend<Flat>();
  expectTypeOf<{ radius: number; d: number }>().not.toExtend<Flat>();
  expectTypeOf<{ radius: number; height: number; w: number }>().not.toExtend<Flat>();
  expectTypeOf<{ radius: number; height: number; h: number }>().not.toExtend<Flat>();
  expectTypeOf<{ radius: number; height: number; d: number }>().not.toExtend<Flat>();
});
