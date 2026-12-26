import { expectTypeOf, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import { onAnyContact, onContactEnd, type Contact2D, type Contact3D } from "../../src/index.js";

it("the 3D contact extends the 2D one, and a 2D callback fits the call", () => {
  expectTypeOf<Contact3D>().toExtend<Contact2D>();
  expectTypeOf<Contact2D>().not.toHaveProperty("normalZ");
  const flat = (a: EntityId, b: EntityId, contact: Contact2D): void => void [a, b, contact];
  expectTypeOf(onAnyContact).toBeCallableWith(flat);
  expectTypeOf(onAnyContact).returns.toEqualTypeOf<() => void>();
  expectTypeOf(onContactEnd).parameter(0).toEqualTypeOf<(other: EntityId) => void>();
});
