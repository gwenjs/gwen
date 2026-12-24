---
title: Shared State
description: Keep score, lives and inventory in a named store with defineStore and useStore.
---

# Shared state

A **store** holds values that several parts of a game read and write: score, lives, inventory. `defineStore` names it. `useStore` gives its plain object to a scene, a system or an actor. Two definitions with the same name, scope and fields read the same state.

```ts check
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineStore, useStore } from "@gwenjs/core/store";

export const Run = defineStore("run", () => ({ score: 0, coins: 0 }));
export const Level = defineScene("Level", () => {
  const run = useStore(Run);
  onEnter(() => {
    run.coins += 1; // a coin is picked up
    run.score += 10;
  });
});
export const newGame = () => Run.reset(); // back to 0, the same object
```

## Scopes

- `"game"` (default): one state per engine, kept until the engine stops.
- `{ scope: "scene" }`: one state per scene instance. A new entry starts again. A `keepAlive` scene that wakes keeps its values. An overlay has its own.

A scene store belongs to the scene `useOwnerScene()` names. With one scene awake, the frame hooks of a global system or a plugin read its store. With no scene, `useStore` throws `CORE:OUTSIDE_SCENE_CONTEXT`. This is the case in `onExit`: call `useStore` in the factory and keep the object.

`reset()` runs where `useStore` runs. It keeps the object and gives it the values of a new `init()`. Nested objects and arrays are new ones: read them again from the store. A store holds strings, numbers, booleans, `null`, arrays and plain objects. A `Map`, a `Set`, a `Date`, a function or a class with methods is a type error at its field.

## Hot reload

On the dev server, a save keeps the values of a `game` store, and of the `scene` store of each scene and overlay it rebuilds. After a broken save, the next good one gives the scene its values back. A broken save closes an overlay: it opens again fresh. A store whose fields change (a key or a kind of value) starts again from the new `init()`; another first value alone changes nothing. A `keepAlive` scene asleep when its file is saved starts again.
