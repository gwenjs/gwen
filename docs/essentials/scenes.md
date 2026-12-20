---
title: Scenes
description: Group systems and actors into discrete game states — menus, gameplay, cutscenes — using defineScene().
---

# Scenes

A **scene** groups the active systems and actors for one game state. Swap scenes to change what runs — pause menu, gameplay, cutscene.

Scene names are a closed set: `defineScene` accepts only the names listed in `GwenSceneRegistry` once that registry is filled by the generated scene types. Until then, and in library or test code, any string is accepted.

Each `src/scenes/*.ts` file needs a `defineScene` call whose first argument is a string literal (`packages/vite/src/scanners/index.ts:85`). A file with no literal throws `VITE:SCENE_NAME_UNRESOLVED` (`packages/vite/src/scanners/index.ts:137`). The same literal in two files throws `VITE:SCENE_NAME_DUPLICATE` and names both paths (`packages/vite/src/scanners/index.ts:153`). A file whose name starts with `_` is skipped (`packages/vite/src/scanners/index.ts:126`). `mainScene` must be one of the discovered names, or `resolveMainScene` throws `VITE:MAIN_SCENE_UNKNOWN` (`packages/vite/src/scanners/index.ts:191`). The Vite plugin writes `.gwen/types/scenes.d.ts` from those names in `buildStart` (`packages/vite/src/index.ts:295`) and from the scenes watcher (`packages/vite/src/index.ts:393`). That file fills `GwenSceneRegistry`. `GwenApp.prepare` writes the same file (`packages/app/src/app.ts:345`).

In dev, a scene file added or removed rewrites `.gwen/types/scenes.d.ts` and reloads the page with `VITE:HMR_SCENE_SET_CHANGED` when the scene names or the main scene change (`packages/vite/src/index.ts:137`, `packages/vite/src/index.ts:391`, `packages/vite/src/index.ts:399`). An edit that keeps the names and the main scene is applied in place.

::: info Auto-imports
In a GWEN project, composables are available without any `import` statement — the framework generates global type declarations at build time. You write `defineScene(...)`, `useSystem(...)`, `onEnter(...)` directly, with no import.
:::

## Setup vs Runtime

This is the most important concept in GWEN: the `defineScene` factory runs **once at bootstrap**, before any scene is active. Everything you write directly in the factory body is the *setup phase* — you declare what the scene owns.

`onEnter` and `onExit` are the *runtime phase* — they run on every navigation.

```ts check
import { type ActorDefinition, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";

declare const PlayerActor: ActorDefinition<{ x: number; y: number }, void>;
const MovementSystem = defineSystem("MovementSystem", () => {});

export const GameScene = defineScene("game", () => {
  // ── Setup phase (once at bootstrap) ──────────────────────────────
  const player = useActor(PlayerActor); // registered — actor does not exist yet
  const move = useSystem(MovementSystem()); // registered — system does not tick yet
  void move;

  // ── Runtime phase (on every navigation) ──────────────────────────
  onEnter(() => {
    player.spawnOnce({ x: 400, y: 530 }); // now it spawns
  });
  onExit(() => player.despawnAll()); // now it cleans up
});
```

The handles captured in setup (`player`, `move`) are available as closures in the runtime callbacks. This declare-then-use pattern is consistent across scenes, actors, systems, and layouts.

What the factory registers lives as long as the scene stays registered on the engine that first built the scene. A `useHook` handler fires on every navigation. An `onCleanup` callback runs once, at `engine.stop()`, after the `engine:stop` hook and after every plugin teardown, not when the router leaves the scene. Plugin services are already released. `onExit` runs on every router leave and at `engine.stop()`. What `onEnter` registers ends when the scene is left, put to sleep or stopped, after `onExit`, in every build. Use a `useHook("engine:stop", ...)` handler for shutdown work that needs a live service. When several cleanups throw, all of them run and `engine.stop()` rejects with the first error.

::: info Scene isolation is automatic
All scene systems are installed at bootstrap time, but the framework automatically **pauses** the systems of every scene that is not the initial one. When `scene:enter` fires, that scene's systems resume. When `scene:beforeLeave` fires, they pause again. You never manage this yourself — `onEnter` / `onExit` handle actors and DOM; the framework handles system ticking.
:::

## Lifecycle Order

When navigating from scene **A** to scene **B**, callbacks fire in this order:

```
B: onPreload(event)                              ← preload the target, awaited
A: onTransitionExit({ from: 'A', to: 'B' })    ← play leave animation, awaited
A: onExit()                                      ← despawn actors, dispose layouts
   scene:leave
   scene:enter
B: onEnter(params?)                              ← spawn actors, load layouts
B: onTransitionEnter({ from: 'A', to: 'B' })    ← play enter animation, awaited
```

`scene:enter` and `scene:leave` notify: the runtime does not wait for them. The transition hooks are gates, awaited.

Preloading is a core seam (`onPreload`, #116); loaders live in `@gwenjs/assets`. See [ADR-0005](https://github.com/gwenjs/gwen/blob/v1-alpha/internals-docs/adr/0005-asset-management.md).

## Preloading

Register preload work with `onPreload` inside the scene factory. Calls accumulate in call order. The callback receives the preload event for the target scene and can report progress with `event.progress`. Loaders live in `@gwenjs/assets`.

```ts check
import { defineScene, onPreload } from "@gwenjs/core/scene";

export const GameScene = defineScene("game", () => {
  onPreload(async (event) => {
    event.progress("level", 1, 1);
  });
});
```

## Declaring Actors

Use `useActor(def)` in the factory body to register an actor and get a spawn handle:

```ts check
import { type ActorDefinition, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";

declare const PlayerActor: ActorDefinition<{ x: number; y: number }, void>;
declare const EnemyActor: ActorDefinition<{ x: number; y: number }, void>;
const MovementSystem = defineSystem("MovementSystem", () => {});

export const GameScene = defineScene("game", () => {
  useSystem(MovementSystem());

  const player = useActor(PlayerActor);
  const enemy = useActor(EnemyActor);

  onEnter(() => {
    player.spawnOnce({ x: 400, y: 530 });
    enemy.spawn({ x: 100, y: 100 });
    enemy.spawn({ x: 700, y: 100 });
  });

  onExit(() => {
    player.despawnAll();
    enemy.despawnAll();
  });
});
```

See [Actors](/essentials/actors) for the full `ActorHandle` API.

A scene factory must not call `spawn()` or `spawnOnce()` of a `useActor()` handle: it throws `CORE:SCENE_SPAWN_IN_FACTORY`. Spawn from `onEnter`.

## Controlling Systems at Runtime

`useSystem()` returns a `SystemHandle` you can use to pause and resume systems during the scene:

```ts check
import { type ActorDefinition, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";

type Player = { takeDamage(n: number): void };
declare const PlayerActor: ActorDefinition<{ x: number; y: number }, Player>;
const CombatSystem = defineSystem("CombatSystem", (target: Player) => {
  void target;
});

export const GameScene = defineScene("game", () => {
  const player = useActor(PlayerActor);
  const combat = useSystem(CombatSystem(player));

  onEnter(() => {
    player.spawnOnce({ x: 400, y: 530 });
  });
  onExit(() => player.despawnAll());

  // During a cutscene — called from a hook or another system:
  // combat.pause()
  // combat.resume()
  void combat;
});
```

| | |
|---|---|
| `SystemHandle.pause()` | Stop frame callbacks, preserve state |
| `SystemHandle.resume()` | Restart callbacks |
| `SystemHandle.destroy()` | Permanently remove system |
| `SystemHandle.active` | `true` if system is running |

::: warning Manual pause and overlays
If a scene overlay pauses the underlying scene, systems are automatically scene-paused. A system you paused manually will not be auto-resumed when the overlay closes — call `.resume()` explicitly.
:::

## Transition Animations

Use `onTransitionExit` and `onTransitionEnter` to play animations around scene changes. Both callbacks are awaited before the engine proceeds.

```ts check
import { defineScene, onTransitionEnter, onTransitionExit } from "@gwenjs/core/scene";

declare function fadeOut(ms: number): Promise<void>;
declare function fadeIn(ms: number): Promise<void>;

export const GameScene = defineScene("game", () => {
  onTransitionExit(async () => {
    await fadeOut(300); // awaited before onExit
  });

  onTransitionEnter(async () => {
    await fadeIn(300); // awaited after onEnter
  });
});
```

## Params, info and options

`defineScene(name, factory, options)` takes the scene options as its third argument. `onEnter` receives the `params` of the move and an `info` object. `onExit` receives `{ to, kept }`.

```ts check
import { defineScene, onEnter, onExit } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function goalReached(): boolean;

export default defineScene(
  "Level",
  () => {
    onEnter((params, info) => {
      const index = params?.index;
      // info?.from: the scene left, or null at start. info?.fresh: false when a kept scene wakes.
      void [index, info?.from, info?.fresh];
    });
    onExit(({ to, kept }) => {
      // to: the scene entered next. kept: true when the instance sleeps and wakes on back().
      void [to, kept];
    });
    onUpdate(() => {
      if (goalReached()) {
        // Frame work of the scene.
      }
    });
  },
  { keepAlive: true },
);
```

`params` is `undefined` when the move passed none, so read it with `params?.`. Read `info` with `info?.` too: it can be `undefined`.

The options are `keepAlive`, `overlay`, `clock`, `preload` and `canEnter`. See [`SceneOptions`](/api/core#sceneoptions) and [Scene Navigation](/essentials/scene-navigation).

## API Summary

| | |
|---|---|
| `defineScene(name, factory, options?)` | Declare a scene and its options |
| `useSystem(plugin)` | Register a system → `SystemHandle` |
| `useActor(def)` | Register actor for this scene → `ActorHandle` |
| `onPreload(cb)` | Run while this scene is the preload target; receives the preload event |
| `onEnter(cb)` | Run when scene activates; receives `params` and `info` (`from`, `fresh`) |
| `onExit(cb)` | Run when scene deactivates; receives `{ to, kept }` |
| `onTransitionExit(cb)` | Before leave animation; receives `{ from, to }` |
| `onTransitionEnter(cb)` | After enter animation; receives `{ from, to }` |
| `useScenes()` | Get the scene navigator: `replace`, `push`, `back`, `close` |
| `SystemHandle.pause()` | Pause system frame callbacks |
| `SystemHandle.resume()` | Resume system frame callbacks |
| `SystemHandle.destroy()` | Permanently remove system |
| `SystemHandle.active` | `true` if system is running |

## Next Steps

- **[Scene Navigation](/essentials/scene-navigation)** — Move between scenes with `useScenes()`.
- **[Actors](/essentials/actors)** — Create named, instance-based entities within scenes.
- **[Layouts](/essentials/layouts)** — Persistent UI layers that survive scene transitions.
- **[Hooks](/essentials/hooks)** — React to scene lifecycle events from systems.
