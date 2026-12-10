import { useEngine as direct } from "@gwenjs/core";
import { useEngine } from "#gwen/core";
import { expect, it } from "vitest";

it("#gwen/core is @gwenjs/core", () => {
  expect(useEngine).toBe(direct);
});
