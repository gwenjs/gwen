import { expect, test } from "vitest";

import { createRealEngine } from "@gwenjs/core/testing";

const DT = 1 / 60;

test("the smoke gate runs a real engine with gc exposed", async () => {
  const gc = Reflect.get(globalThis, "gc");
  expect(typeof gc).toBe("function");
  if (typeof gc !== "function") return;
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64 });
  try {
    await handle.advance(3, DT);
    // The gate has no byte limit: it proves the alloc run exposes gc on a live engine.
    gc();
  } finally {
    await handle.dispose();
  }
});
