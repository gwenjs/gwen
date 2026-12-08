import { describe, expect, it } from "vitest";

import type { CoreVariant } from "@gwenjs/core";
import { createRealEngine } from "@gwenjs/core/testing";
import { GwenError } from "@gwenjs/schema";
import { Physics3DPlugin } from "@gwenjs/physics3d";

const CODE = "PHYSICS3D:WASM_VARIANT_MISMATCH";

/** The error `use` rejected with, or `undefined` when it resolved. */
async function rejection(use: () => Promise<unknown>): Promise<unknown> {
  try {
    await use();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

function expectMismatch(err: unknown, variant: string): void {
  expect(err).toBeInstanceOf(GwenError);
  if (!(err instanceof GwenError)) return;
  expect(err.code).toBe(CODE);
  expect(err.message).toContain(`Active core variant is "${variant}".`);
}

/** Use the plugin on a real `variant` engine, twice. Dispose the engine after. */
async function useTwice(variant: CoreVariant): Promise<readonly [unknown, unknown]> {
  const handle = await createRealEngine({ variant, maxEntities: 8 });
  try {
    const first = await rejection(() => handle.engine.use(Physics3DPlugin({ maxEntities: 8 })));
    const second = await rejection(() => handle.engine.use(Physics3DPlugin({ maxEntities: 8 })));
    return [first, second];
  } finally {
    await handle.dispose();
  }
}

describe("physics3d on a wrong core build", () => {
  it("light build rejects with PHYSICS3D:WASM_VARIANT_MISMATCH naming the variant", async () => {
    const [first] = await useTwice("light");
    expectMismatch(first, "light");
  });

  it("physics2d build rejects with PHYSICS3D:WASM_VARIANT_MISMATCH naming the variant", async () => {
    const [first] = await useTwice("physics2d");
    expectMismatch(first, "physics2d");
  });

  it("light build rejects the same way on a second use", async () => {
    const [, second] = await useTwice("light");
    expectMismatch(second, "light");
  });

  it("physics2d build rejects the same way on a second use", async () => {
    const [, second] = await useTwice("physics2d");
    expectMismatch(second, "physics2d");
  });
});
