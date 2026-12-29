---
title: "@gwenjs/core/testing"
description: "Aides de test : moteur actif, fenêtre d'allocation, schéma et fixtures WASM."
---

# @gwenjs/core/testing

Aucune garantie semver. Importez-le depuis les tests et les benchs, jamais depuis du code de production. L'entrée n'importe pas vitest.

Exports : `setActiveEngine`, `clearActiveEngine`, `measureAllocations`, `computeSchemaLayout`, `componentRegistryFor`, `setEntityDormant`, `hotReplaceActor`, `hotReplaceScene`, `NO_MEMORY_WASM`, `wasmDataUrl`, `wasmArtifactPath`, `wasmArtifactDir`, `nodeArtefactUrls`. Types : `AllocationReport`, `MeasureAllocOptions`, `SchemaLayout`.

## Moteur actif

`setActiveEngine(engine)` place `engine` dans le slot actif, donc `useEngine()` le renvoie. Un second appel remplace le premier. `clearActiveEngine()` vide le slot et ne lève rien s'il est déjà vide. Après un vidage, `useEngine()` lève `GwenContextError` avec le code `CORE:OUTSIDE_ENGINE_CONTEXT`.

```ts check
import { afterEach } from "vitest";
import { clearActiveEngine } from "@gwenjs/core/testing";

afterEach(() => {
  clearActiveEngine();
});
```

## Fenêtre d'allocation

`measureAllocations(run, opts)` lance `run` une fois, après `opts.warmup` passes d'échauffement, et renvoie un `AllocationReport` : `allocatedBytes`, `gcCount`, `retainedBytes` et `bytesPerOp`. `MeasureAllocOptions` porte `warmup` et `ops`. Elle rejette avec une `GwenError` : `CORE:ALLOC_OPS_INVALID` quand `ops` n'est pas un entier strictement positif, `CORE:ALLOC_WARMUP_INVALID` quand `warmup` n'est pas un entier supérieur ou égal à 0, et `CORE:ALLOC_GC_MISSING` sans `--expose-gc`. Voir [la page des erreurs](/fr/api/errors#core-alloc-gc-missing).

## Aides schéma et moteur

`computeSchemaLayout` renvoie la disposition en octets d'un schéma de composant, typée `SchemaLayout`. `componentRegistryFor(engine)` renvoie le registre de composants d'un moteur. `setEntityDormant(engine, id, dormant)` pose le drapeau de dormance d'une entité du pool et renvoie `false` si le moteur ou l'entité est inconnu. `hotReplaceActor(prev, next)` est le remplacement à chaud d'acteur de `@gwenjs/core/hmr` ; dans un build de production, il ne remplace rien. `hotReplaceScene(prev, next)` est le remplacement à chaud de scène de `@gwenjs/core/hmr`, sur les moteurs démarrés avec `startScenes` ; dans un build de production, il ne remplace rien. Les deux résolvent avec un rapport. Quand `status` vaut `applied`, `count` est le nombre qui exécute maintenant `next` (des instances pour un acteur, des moteurs pour une scène). `failed`, présent seulement quand le nouveau code a levé, est le nombre qui ne l'exécute pas.

## Fixtures WASM

`NO_MEMORY_WASM` est un module qui compile mais n'exporte aucune mémoire. `wasmDataUrl(bytes)` transforme des octets en URL `data:application/wasm;base64,`.

## Recherche des artefacts WASM

`wasmArtifactPath(variant, fileName)` renvoie le chemin absolu d'un artefact construit, par exemple `wasmArtifactPath("light", "gwen_core_factory.js")`. `wasmArtifactDir(variant)` renvoie le dossier d'une variante, et `wasmArtifactDir()` renvoie le dossier `wasm` qui les contient. `wasmArtifactDir` ne fait que localiser : il ne lève rien pour une variante non construite. `nodeArtefactUrls(variant)` renvoie `{ jsUrl, wasmUrl }` : une URL `file:` de `gwen_core_factory.js` et une URL `data:application/wasm;base64,` des octets du `.wasm`. Les trois donnent le même résultat depuis n'importe quel dossier de travail. Quand un fichier manque, `wasmArtifactPath` et `nodeArtefactUrls` lèvent une `GwenError` avec le code `CORE:WASM_LOAD_ERROR` et le message `WASM artifact missing for variant "<variant>": <path>. Run pnpm build:wasm.` Voir [la page des erreurs](/fr/api/errors#core-wasm-load-error).
