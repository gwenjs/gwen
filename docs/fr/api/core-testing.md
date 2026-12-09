---
title: "@gwenjs/core/testing"
description: "Aides de test : moteur actif, fenêtre d'allocation, schéma et fixtures WASM."
---

# @gwenjs/core/testing

Aucune garantie semver. Importez-le depuis les tests et les benchs, jamais depuis du code de production. L'entrée n'importe pas vitest.

Exports : `setActiveEngine`, `clearActiveEngine`, `measureAllocations`, `computeSchemaLayout`, `componentRegistryFor`, `setEntityDormant`, `NO_MEMORY_WASM`, `wasmDataUrl`. Types : `AllocationReport`, `MeasureAllocOptions`.

## Moteur actif

`setActiveEngine(engine)` place `engine` dans le slot actif, donc `useEngine()` le renvoie. Un second appel remplace le premier. `clearActiveEngine()` vide le slot et ne lève rien s'il est déjà vide. Après un vidage, `useEngine()` lève `GwenContextError` avec le code `CORE:OUTSIDE_ENGINE_CONTEXT`.

```ts
import { afterEach } from "vitest";
import { clearActiveEngine } from "@gwenjs/core/testing";

afterEach(() => {
  clearActiveEngine();
});
```

## Fenêtre d'allocation

`measureAllocations(run, opts)` lance `run` une fois, après `opts.warmup` passes d'échauffement, et renvoie un `AllocationReport` : `allocatedBytes`, `gcCount`, `retainedBytes` et `bytesPerOp`. `MeasureAllocOptions` porte `warmup` et `ops`. Elle rejette `ops` inférieur à 1 avec `[ALLOC GATE] measureAllocations: ops must be > 0`. Sans `--expose-gc`, elle lève `[ALLOC GATE] run via pnpm test:alloc (--expose-gc missing)`.

## Aides schéma et moteur

`computeSchemaLayout` renvoie la disposition en octets d'un schéma de composant. `componentRegistryFor(engine)` renvoie le registre de composants d'un moteur. `setEntityDormant(engine, id, dormant)` pose le drapeau de dormance d'une entité du pool et renvoie `false` si le moteur ou l'entité est inconnu.

## Fixtures WASM

`NO_MEMORY_WASM` est un module qui compile mais n'exporte aucune mémoire. `wasmDataUrl(bytes)` transforme des octets en URL `data:application/wasm;base64,`.
