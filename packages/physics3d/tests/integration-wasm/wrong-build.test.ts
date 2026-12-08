import { describe, expect, it } from "vitest";

import { GwenError } from "@gwenjs/schema";
import { createRealEngine } from "@gwenjs/core/testing";
import { Physics3DPlugin } from "@gwenjs/physics3d";

/** The errors `engine.use` rejected with, one per attempt, on a real `variant` engine. */
async function rejection(variant: "light" | "physics2d", times: number): Promise<GwenError[]> {
  const handle = await createRealEngine({ variant, maxEntities: 8 });
  const errors: GwenError[] = [];
  try {
    for (let i = 0; i < times; i++) {
      try {
        await handle.engine.use(Physics3DPlugin());
      } catch (err: unknown) {
        if (!(err instanceof GwenError)) throw err;
        errors.push(err);
      }
    }
  } finally {
    await handle.dispose();
  }
  return errors;
}

describe("physics3d on the wrong real build", () => {
  it.each(["light", "physics2d"] as const)(
    "PHYSICS3D:WASM_VARIANT_MISMATCH with Active core variant %s, and again on a second use",
    async (variant) => {
      const errors = await rejection(variant, 2);
      expect(errors).toHaveLength(2);
      for (const err of errors) {
        expect(err.code).toBe("PHYSICS3D:WASM_VARIANT_MISMATCH");
        expect(err.message).toContain(`Active core variant is "${variant}".`);
      }
    },
  );
});
