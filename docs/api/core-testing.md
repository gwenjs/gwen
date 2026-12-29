---
title: "@gwenjs/core/testing"
description: "Test helpers: active engine, allocation window, schema and WASM fixtures."
---

# @gwenjs/core/testing

No semver guarantee. Import it from tests and benches only, never from production code. The entry pulls no vitest.

Exports: `setActiveEngine`, `clearActiveEngine`, `measureAllocations`, `computeSchemaLayout`, `componentRegistryFor`, `setEntityDormant`, `hotReplaceActor`, `hotReplaceScene`, `NO_MEMORY_WASM`, `wasmDataUrl`, `wasmArtifactPath`, `wasmArtifactDir`, `nodeArtefactUrls`. Types: `AllocationReport`, `MeasureAllocOptions`, `SchemaLayout`.

## Active engine

`setActiveEngine(engine)` puts `engine` in the active slot, so `useEngine()` returns it. A second call replaces the first. `clearActiveEngine()` empties the slot and does not throw when it is already empty. After a clear, `useEngine()` throws `GwenContextError` with code `CORE:OUTSIDE_ENGINE_CONTEXT`.

```ts check
import { afterEach } from "vitest";
import { clearActiveEngine } from "@gwenjs/core/testing";

afterEach(() => {
  clearActiveEngine();
});
```

## Allocation window

`measureAllocations(run, opts)` runs `run` once after `opts.warmup` warm-up runs and returns an `AllocationReport`: `allocatedBytes`, `gcCount`, `retainedBytes` and `bytesPerOp`. `MeasureAllocOptions` holds `warmup` and `ops`. It rejects with a `GwenError`: `CORE:ALLOC_OPS_INVALID` when `ops` is not a positive integer, `CORE:ALLOC_WARMUP_INVALID` when `warmup` is not an integer of 0 or more, and `CORE:ALLOC_GC_MISSING` without `--expose-gc`. See [the errors page](/api/errors#core-alloc-gc-missing).

## Schema and engine helpers

`computeSchemaLayout` returns the byte layout of a component schema, typed `SchemaLayout`. `componentRegistryFor(engine)` returns the component registry of an engine. `setEntityDormant(engine, id, dormant)` sets the pool dormancy flag of an entity and returns `false` when the engine or the entity is unknown. `hotReplaceActor(prev, next)` is the actor hot swap of `@gwenjs/core/hmr`; in a production build it swaps nothing. `hotReplaceScene(prev, next)` is the scene hot swap of `@gwenjs/core/hmr`, on the engines started with `startScenes`; in a production build it swaps nothing. Both resolve with a report. When `status` is `applied`, `count` is the number that now runs `next` (instances for an actor, engines for a scene). `failed`, present only when new code threw, is the number that does not.

## WASM fixtures

`NO_MEMORY_WASM` is a module that compiles but exports no memory. `wasmDataUrl(bytes)` turns bytes into a `data:application/wasm;base64,` URL.

## WASM artefact lookups

`wasmArtifactPath(variant, fileName)` returns the absolute path of a built artefact, for example `wasmArtifactPath("light", "gwen_core_factory.js")`. `wasmArtifactDir(variant)` returns the folder of a variant, and `wasmArtifactDir()` returns the `wasm` folder that holds them. `wasmArtifactDir` only locates: it does not throw for a variant that is not built. `nodeArtefactUrls(variant)` returns `{ jsUrl, wasmUrl }`: a `file:` URL of `gwen_core_factory.js` and a `data:application/wasm;base64,` URL of the `.wasm` bytes. All three give the same result from any working directory. When a file is missing, `wasmArtifactPath` and `nodeArtefactUrls` throw a `GwenError` with code `CORE:WASM_LOAD_ERROR` and the message `WASM artifact missing for variant "<variant>": <path>. Run pnpm build:wasm.` See [the errors page](/api/errors#core-wasm-load-error).
