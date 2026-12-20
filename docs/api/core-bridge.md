---
title: "@gwenjs/core/bridge"
description: "Typed view of the live WASM glue."
---
<!-- docs-check: guarded -->

# @gwenjs/core/bridge

`defineWasmSurface` builds a `WasmSurfaceSpec`. The plugin declares an `Exports` interface. `id`, `exports` and `codePrefix` are required. `useWasmSurface` binds that spec to the current engine and returns a `WasmSurfaceHandle`.

`exports` is the live glue, typed as `Exports`, and is not checked on read. `variant` is the build of this engine. `memory` is `getLinearMemory()`: a `WebAssembly.Memory`, or `null` after dispose. `allocSharedBuffer` and `freeSharedBuffer` delegate to the engine bridge. `mapError` turns a raw export failure into `GwenWasmError`, and a trap into `GwenWasmPanicError`. `call` is the allocating wrapper. The hot path is a direct `exports` call inside a try/catch you built once.

Call `requireExports()` in setup. It throws `CORE:WASM_EXPORT_MISSING` with `Missing WASM exports: a, b.` and the surface `id` when a declared name is absent.

```ts check
import { defineWasmSurface, useWasmSurface } from "@gwenjs/core/bridge";

interface Exports {
  count_entities: () => number;
  stats: () => string;
}

const surface = defineWasmSurface<Exports>({
  id: "demo",
  exports: ["count_entities", "stats"],
  codePrefix: "DEMO:",
});

function setup(): void {
  const handle = useWasmSurface(surface);
  handle.requireExports();
}
```
