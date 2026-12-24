---
title: Sauvegarde
description: Écrivez vos stores dans un emplacement avec useSave.
---

# Sauvegarde

`useSave` écrit des [stores](/fr/essentials/shared-state) dans un emplacement. Appelez-le là où `useStore` fonctionne. Ses méthodes marchent ensuite, après un `await`. Cette version écrit une sauvegarde : sa relecture arrivera plus tard.

```ts check
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineStore, useSave, useStore } from "@gwenjs/core/store";

const Run = defineStore("run", () => ({ score: 0, lives: 3 }));

export const Level = defineScene("Level", () => {
  const run = useStore(Run);
  const save = useSave({ slot: "main", version: 1, stores: [Run] });
  onEnter(async () => {
    if (await save.exists()) await save.clear(); // oublie la dernière partie
    run.score += 10;
    await save.write();
  });
});
```

- `write()` sauvegarde les stores tels qu'ils sont à l'appel.
- `exists()` dit si l'emplacement contient une sauvegarde.
- `clear()` vide l'emplacement.

`version` est un entier positif, écrit avec les stores. Chaque store de la liste a son propre nom.

## Ce qui est sauvegardé

Seulement les stores de la liste. Le monde, les entités et les composants ne sont pas sauvegardés. Un store contient des chaînes, des nombres finis, des booléens, `null`, des tableaux et des objets simples : `NaN` et `Infinity` sont écrits `null`.

## Où va le texte

Un plugin fournit le service `saveStorage`. Sans lui, chaque méthode rejette. Dans un navigateur, [`indexedDbStorage()`](/fr/api/renderer-core#indexeddbstorage) en crée un :

```ts check
import { definePlugin } from "@gwenjs/kit/plugin";
import { indexedDbStorage } from "@gwenjs/renderer-core";

export const SaveStoragePlugin = definePlugin({ provides: ["saveStorage"] }, () => ({
  name: "my-game:save-storage",
  setup(engine) {
    engine.provide("saveStorage", indexedDbStorage());
  },
}));
```
