---
title: "@gwenjs/core/testing"
description: "Test helpers: active engine, allocation window, schema and WASM fixtures."
---

# @gwenjs/core/testing

No semver guarantee. Import it from tests and benches only, never from production code. The entry pulls no vitest.

Exports: `setActiveEngine`, `clearActiveEngine`, `measureAllocations`, `computeSchemaLayout`, `componentRegistryFor`, `setEntityDormant`, `NO_MEMORY_WASM`, `wasmDataUrl`. Types: `AllocationReport`, `MeasureAllocOptions`.

## Active engine

`setActiveEngine(engine)` puts `engine` in the active slot, so `useEngine()` returns it. A second call replaces the first. `clearActiveEngine()` empties the slot and does not throw when it is already empty. After a clear, `useEngine()` throws `GwenContextError` with code `CORE:OUTSIDE_ENGINE_CONTEXT`.

```ts
import { afterEach } from "vitest";
import { clearActiveEngine } from "@gwenjs/core/testing";

afterEach(() => {
  clearActiveEngine();
});
```

## Allocation window

`measureAllocations(run, opts)` runs `run` once after `opts.warmup` warm-up runs and returns an `AllocationReport`: `allocatedBytes`, `gcCount`, `retainedBytes` and `bytesPerOp`. `MeasureAllocOptions` holds `warmup` and `ops`. It rejects `ops` below 1 with `[ALLOC GATE] measureAllocations: ops must be > 0`. Without `--expose-gc` it throws `[ALLOC GATE] run via pnpm test:alloc (--expose-gc missing)`.

## Schema and engine helpers

`computeSchemaLayout` returns the byte layout of a component schema. `componentRegistryFor(engine)` returns the component registry of an engine. `setEntityDormant(engine, id, dormant)` sets the pool dormancy flag of an entity and returns `false` when the engine or the entity is unknown.

## WASM fixtures

`NO_MEMORY_WASM` is a module that compiles but exports no memory. `wasmDataUrl(bytes)` turns bytes into a `data:application/wasm;base64,` URL.
