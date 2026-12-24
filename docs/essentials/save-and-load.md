---
title: Save and load
description: Write your stores to a slot with useSave.
---

# Save and load

`useSave` writes [stores](/essentials/shared-state) to a slot. Call it where `useStore` runs. Its methods work later, after an `await`. This version writes a save: reading it back comes later.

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

## What is saved

Only the stores you list. The world, entities and components are not saved. A store holds strings, finite numbers, booleans, `null`, arrays and plain objects: `NaN` and `Infinity` are written as `null`.

## Where the text goes

A plugin provides the `saveStorage` service. Without it, each method rejects. In a browser, [`indexedDbStorage()`](/api/renderer-core#indexeddbstorage) makes one:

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
