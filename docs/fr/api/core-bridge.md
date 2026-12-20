---
title: "@gwenjs/core/bridge"
description: "Vue typée de la glue WASM active."
---
<!-- docs-check: guarded -->

# @gwenjs/core/bridge

`defineWasmSurface` construit un `WasmSurfaceSpec`. Le plugin déclare une interface `Exports`. `id`, `exports` et `codePrefix` sont requis. `useWasmSurface` lie cette spec au moteur courant et renvoie un `WasmSurfaceHandle`.

`exports` est la glue active, typée comme `Exports`, et n'est pas vérifiée à la lecture. `variant` est la variante de ce moteur. `memory` est `getLinearMemory()` : une `WebAssembly.Memory`, ou `null` après dispose. `allocSharedBuffer` et `freeSharedBuffer` délèguent au pont du moteur. `mapError` transforme un échec brut en `GwenWasmError`, et un trap en `GwenWasmPanicError`. `call` est l'enveloppe qui alloue. Le chemin chaud est un appel direct à `exports` dans un try/catch construit une seule fois.

Appelez `requireExports()` dans le setup. Il lève `CORE:WASM_EXPORT_MISSING` avec `Missing WASM exports: a, b.` et l'`id` de la surface quand un nom déclaré est absent.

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
