import { expectTypeOf } from "vitest";
import { useEngine } from "../../src/index";
import type { GwenEngine } from "../../src/index";

// The public composable names the public engine type, not a kernel type the entry does not export.
expectTypeOf<Parameters<typeof useEngine>>().toEqualTypeOf<[composable?: string | undefined]>();
expectTypeOf<ReturnType<typeof useEngine>>().toEqualTypeOf<GwenEngine>();
