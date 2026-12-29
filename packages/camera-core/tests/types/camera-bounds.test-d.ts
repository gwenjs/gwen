import { expectTypeOf } from "vitest";
import type { BoundsOpts2D, Camera2DHandle, Camera3DHandle } from "../../src/index.js";

// A 2D camera says what its bounds hold; the options of a perspective one do not offer it.
expectTypeOf<BoundsOpts2D["holds"]>().toEqualTypeOf<"view" | "center" | undefined>();
expectTypeOf<Parameters<Camera2DHandle["setBounds"]>[0]>().toHaveProperty("holds");
expectTypeOf<Parameters<Camera3DHandle["setBounds"]>[0]>().not.toHaveProperty("holds");
