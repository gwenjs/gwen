import type { NumericAccessor } from "@gwenjs/schema";
import { describe, expectTypeOf, it } from "vitest";

import type { HandledNumericAccessor } from "../../src/schema";

describe("numeric accessor handlers", () => {
  it("every numeric accessor has a handler", () => {
    // A missing `case` leaves a name in the Exclude: the line stops compiling.
    expectTypeOf<Exclude<NumericAccessor, HandledNumericAccessor>>().toEqualTypeOf<never>();
    expectTypeOf<HandledNumericAccessor>().toEqualTypeOf<NumericAccessor>();
  });
});
