import type { NumericAccessor } from "@gwenjs/schema";
import { describe, expectTypeOf, it } from "vitest";

import type { HandledNumericAccessor } from "../../src/schema";

describe("numeric accessor handlers", () => {
  it("every numeric accessor has a handler", () => {
    expectTypeOf<Exclude<NumericAccessor, HandledNumericAccessor>>().toEqualTypeOf<never>();
    expectTypeOf<HandledNumericAccessor>().toEqualTypeOf<NumericAccessor>();
  });
});
