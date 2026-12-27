---
title: Sauvegarde
description: Écrivez vos stores dans un emplacement avec useSave, et rechargez-les.
---

# Sauvegarde

`useSave` écrit des [stores](/fr/essentials/shared-state) dans un emplacement et les relit. Appelez-le là où `useStore` fonctionne. Ses méthodes marchent ensuite, après un `await`.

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

## Charger une partie

```ts check
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineStore, useSave } from "@gwenjs/core/store";

const Run = defineStore("run", () => ({ score: 0 }));

export const Menu = defineScene("Menu", () => {
  // La version 1 appelait le score `points`.
  const migrate = (version: number, data: Readonly<Record<string, unknown>>) => {
    const run = data["run"];
    const old = version === 1 && typeof run === "object" && run !== null && "points" in run;
    return old ? { ...data, run: { score: run.points } } : { ...data };
  };
  const save = useSave({ slot: "main", version: 2, stores: [Run], migrate });
  onEnter(async () => void console.log(await save.load()));
});
```

- `load()` remplit les stores sur place : l'objet donné par `useStore` reste le même.
- Chaque store reçoit les valeurs d'un nouvel `init()`, puis les valeurs sauvegardées. Un champ ajouté depuis la sauvegarde prend sa valeur d'`init()`, au premier niveau du store seulement. Un champ ajouté dans un objet imbriqué manque après `load()` : augmentez `version` et ajoutez-le dans `migrate` (voir [Mettre à jour votre jeu](#mettre-a-jour-votre-jeu)). Un store absent de la sauvegarde repart de zéro. Un store tableau reçoit exactement les éléments sauvegardés.

`load()` remplit tous les stores ou aucun. Il ne rejette que si le stockage échoue : une mauvaise sauvegarde rend `{ ok: false, reason }`.

| `reason` | Sens |
| --- | --- |
| `empty` | L'emplacement est vide. |
| `corrupt` | Le texte n'est pas une sauvegarde, un store ou un champ n'a pas le genre que donne `init()` (`null` convient à tout champ), ou `migrate` a échoué. |
| `newer` | La version sauvegardée dépasse `version`. |

## Mettre à jour votre jeu

Augmentez `version` quand la forme d'un store change. Pour une sauvegarde plus ancienne, `load()` lance `migrate` une fois, avec la version sauvegardée et les données par nom de store. Il rend les données à charger, vérifiées comme une sauvegarde. Il n'est pas `async`. Sans `migrate`, les anciennes données sont chargées telles quelles.

## Ce qui est sauvegardé

Seulement les stores de la liste. Le monde, les entités et les composants ne sont pas sauvegardés. Un store contient des chaînes, des nombres, des booléens, `null`, des tableaux et des objets simples. `NaN` et `Infinity` sont relus tels quels.

## Où va le texte

Dans un navigateur, il n'y a rien à configurer : sans stockage à vous, le texte va dans IndexedDB. Chaque méthode ne rejette que sans `indexedDB` (Node, un serveur) et sans stockage du jeu. Deux jeux sur la même origine web partagent cette base : ils ont besoin de deux noms d'emplacement.

Pour garder le texte ailleurs, un plugin fournit le service `saveStorage`. Il l'emporte, quelle que soit la place du plugin dans la liste. En voici un, avec [`indexedDbStorage()`](/fr/api/renderer-core#indexeddbstorage) :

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
