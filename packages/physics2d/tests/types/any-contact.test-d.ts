import { expectTypeOf, it } from "vitest";
import { onAnyContact, type Contact2D } from "../../src/index";

it("onAnyContact of physics2d gives a Contact2D", () => {
  type Heard = Parameters<Parameters<typeof onAnyContact>[0]>[2];
  expectTypeOf<Heard>().toEqualTypeOf<Contact2D>();
  expectTypeOf<Heard>().not.toHaveProperty("normalZ");
});
