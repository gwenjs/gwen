---
title: Shared State
description: Keep score, lives and inventory in a named store with defineStore and useStore.
---

# Shared state

A **store** holds values that several parts of a game read and write: score, lives, inventory. `defineStore` names it. `useStore` gives its plain object to a scene, a system or an actor. Two definitions with the same name and scope read the same state.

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

## Reset

`reset()` runs where `useStore` runs. It keeps the object and gives it the values of a new `init()`. Nested objects and arrays are new ones: read them again from the store. A store holds strings, numbers, booleans, `null`, arrays and plain objects. A `Map`, a `Set`, a `Date`, a function or a class with methods is a type error at its field.
