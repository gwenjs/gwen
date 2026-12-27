---
title: Save and load
description: Write your stores to a slot with useSave, and load them back.
---

# Save and load

`useSave` writes [stores](/essentials/shared-state) to a slot and reads them back. Call it where `useStore` runs. Its methods work later, after an `await`.

```ts check
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineStore, useSave, useStore } from "@gwenjs/core/store";

const Run = defineStore("run", () => ({ score: 0, lives: 3 }));

export const Level = defineScene("Level", () => {
  const run = useStore(Run);
  const save = useSave({ slot: "main", version: 1, stores: [Run] });
  onEnter(async () => {
    if (await save.exists()) await save.clear(); // forget the last game
    run.score += 10;
    await save.write();
  });
});
```

- `write()` saves the stores as they are at the call.
- `exists()` says whether the slot holds a save.
- `clear()` empties the slot.

`version` is a positive integer, written with the stores. Each store of the list needs its own name.

## Load a game

```ts check
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineStore, useSave } from "@gwenjs/core/store";

const Run = defineStore("run", () => ({ score: 0 }));

export const Menu = defineScene("Menu", () => {
  // Version 1 called the score `points`.
  const migrate = (version: number, data: Readonly<Record<string, unknown>>) => {
    const run = data["run"];
    const old = version === 1 && typeof run === "object" && run !== null && "points" in run;
    return old ? { ...data, run: { score: run.points } } : { ...data };
  };
  const save = useSave({ slot: "main", version: 2, stores: [Run], migrate });
  onEnter(async () => void console.log(await save.load()));
});
```

- `load()` fills the stores in place: the object `useStore` gave stays the same.
- Each store gets the values of a new `init()`, then the saved ones. A field added since the save has its `init()` value, at the first level of a store only. A field added inside a nested object is missing after `load()`: raise `version` and add it in `migrate` (see [Update your game](#update-your-game)). A store that is not in the save starts again. An array store gets exactly the saved elements.

`load()` fills every store or none. It rejects only when the storage fails: a bad save resolves `{ ok: false, reason }`.

| `reason` | Meaning |
| --- | --- |
| `empty` | The slot holds nothing. |
| `corrupt` | The text is not a save, a store or a field is not of the kind `init()` gives (`null` fits any field), or `migrate` failed. |
| `newer` | The save has a version above `version`. |

## Update your game

Raise `version` when the shape of a store changes. For an older save, `load()` runs `migrate` once, with the saved version and the data by store name. It returns the data to load, checked as a save is. It is not `async`. With no `migrate`, older data is loaded as it is.

## What is saved

Only the stores you list. The world, entities and components are not saved. A store holds strings, numbers, booleans, `null`, arrays and plain objects. `NaN` and `Infinity` come back as they were.

## Where the text goes

In a browser there is nothing to set up: with no storage of yours, the text goes to IndexedDB. Each method rejects only with no `indexedDB` (Node, a server) and no storage of the game. Two games on one web origin share that database: they need two slot names.

To keep the text elsewhere, a plugin provides the `saveStorage` service. It wins, wherever the plugin is in the list. Here is one, with [`indexedDbStorage()`](/api/renderer-core#indexeddbstorage):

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
