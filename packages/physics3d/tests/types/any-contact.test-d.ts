import { expectTypeOf, it } from "vitest";
import { onAnyContact, type Contact3D } from "../../src/index";

it("onAnyContact of physics3d gives a Contact3D", () => {
  type Heard = Parameters<Parameters<typeof onAnyContact>[0]>[2];
  expectTypeOf<Heard>().toEqualTypeOf<Contact3D>();
  expectTypeOf<Heard>().toHaveProperty("normalZ");
});
