import { describe, expectTypeOf, it } from "vitest";
import { defineGwenModule } from "../src/module";

interface FixtureOptions {
  level: number;
  pos: { x: number; y: number };
}

const fixture = defineGwenModule<FixtureOptions>({ meta: { name: "@test/fixture" }, setup() {} });

describe("module call options", () => {
  it("the call options are DeepPartial of Options", () => {
    expectTypeOf(fixture).toBeCallableWith();
    expectTypeOf(fixture).toBeCallableWith({});
    expectTypeOf(fixture).toBeCallableWith({ level: 1 });
    expectTypeOf(fixture).toBeCallableWith({ pos: { y: 1 } });
    type CallOptions = NonNullable<Parameters<typeof fixture>[0]>;
    expectTypeOf<{ level: string }>().not.toExtend<CallOptions>();
    expectTypeOf<{ nope: number }>().not.toExtend<CallOptions>();
    expectTypeOf<{ pos: { y: string } }>().not.toExtend<CallOptions>();
  });
});
