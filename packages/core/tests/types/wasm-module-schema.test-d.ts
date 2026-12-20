import { expectTypeOf } from "vitest";

import type { GwenEngine } from "../../src/engine/types/engine";
import { useWasmModule } from "../../src/system/runtime/define-system";

declare module "@gwenjs/schema" {
  interface GwenWasmModules {
    schemaOnly: WebAssembly.Exports & { onlySchema(): string };
  }
}

declare const engine: GwenEngine;

const handle = useWasmModule("schemaOnly");
expectTypeOf(handle.exports.onlySchema).toEqualTypeOf<() => string>();
expectTypeOf(engine.getWasmModule("schemaOnly").exports.onlySchema).toEqualTypeOf<() => string>();

// @ts-expect-error a name nobody declared
useWasmModule("neverDeclared");
// @ts-expect-error a name nobody declared
engine.getWasmModule("neverDeclared");
