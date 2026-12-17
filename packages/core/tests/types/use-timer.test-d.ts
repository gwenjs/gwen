import { expectTypeOf, it } from "vitest";
import { useTimer, type TimerHandle, type TimerOptions } from "../../src/system/index";

it("useTimer returns a TimerHandle", () => {
  expectTypeOf(useTimer(1, () => {})).toEqualTypeOf<TimerHandle>();
  expectTypeOf<TimerHandle["remaining"]>().toEqualTypeOf<number>();
  expectTypeOf<TimerHandle["done"]>().toEqualTypeOf<boolean>();
  expectTypeOf<TimerOptions["repeat"]>().toEqualTypeOf<boolean | undefined>();
});
