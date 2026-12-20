import { expectTypeOf, it } from "vitest";

import type { GwenEngine } from "../../src/engine/types/engine";
import { useWasmModule } from "../../src/system/runtime/define-system";

declare module "@gwenjs/schema" {
  interface GwenWasmModules {
    schemaOnly: WebAssembly.Exports & { onlySchema(): string };
  }
}

declare const engine: GwenEngine;

type EngineName = Parameters<typeof engine.getWasmModule>[0];
type ComposableName = Parameters<typeof useWasmModule>[0];

it("GwenWasmModules augmented on @gwenjs/schema types useWasmModule and getWasmModule", () => {
  const handle = useWasmModule("schemaOnly");
  expectTypeOf(handle.exports.onlySchema).toEqualTypeOf<() => string>();
  expectTypeOf(engine.getWasmModule("schemaOnly").exports.onlySchema).toEqualTypeOf<() => string>();

  // The two accessors take `keyof GwenWasmModules`: a declared name is accepted, an undeclared one is not.
  expectTypeOf<"schemaOnly">().toExtend<EngineName>();
  expectTypeOf<"neverDeclared">().not.toExtend<EngineName>();
  expectTypeOf<"schemaOnly">().toExtend<ComposableName>();
  expectTypeOf<"neverDeclared">().not.toExtend<ComposableName>();
});
