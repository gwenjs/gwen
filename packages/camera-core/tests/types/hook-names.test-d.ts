import { expectTypeOf } from "vitest";
import { useHook } from "#gwen/core";
import "../../src/index.js";

useHook("camera:activate", (payload) => {
  const id: string = payload.viewportId;
  expectTypeOf(id).toEqualTypeOf<string>();
});
