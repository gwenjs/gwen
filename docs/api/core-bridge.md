---
title: "@gwenjs/core/bridge"
description: "Typed view of the live WASM glue."
---

# @gwenjs/core/bridge

`defineWasmSurface` names the glue exports a caller may use. `useWasmSurface` binds that surface to the current engine and returns a `WasmSurfaceHandle`.

`exports` is the live glue object, typed as the declared names. `requireExports()` throws `CORE:WASM_EXPORT_MISSING` when a declared name is absent. `mapError` turns a raw export failure into `GwenWasmError`, and a trap into `GwenWasmPanicError`. `call` is the allocating wrapper. The hot path is a direct `exports` call inside a try/catch you built once.
