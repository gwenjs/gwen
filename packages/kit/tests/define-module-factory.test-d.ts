import { describe, it } from "vitest";
import { defineGwenModule } from "../src/module";

interface FixtureOptions {
  level: number;
  pos: { x: number; y: number };
}

const fixture = defineGwenModule<FixtureOptions>({ meta: { name: "@test/fixture" }, setup() {} });

describe("module call options", () => {
  it("the call options are DeepPartial of Options", () => {
    fixture();
    fixture({});
    fixture({ level: 1 });
    fixture({ pos: { y: 1 } });
    // @ts-expect-error level is a number
    fixture({ level: "x" });
    // @ts-expect-error nope is not an option
    fixture({ nope: 1 });
    // @ts-expect-error pos.y is a number
    fixture({ pos: { y: "a" } });
  });
});
