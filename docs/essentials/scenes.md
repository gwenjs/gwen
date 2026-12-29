---
title: Scenes
description: Group systems and actors into discrete game states — menus, gameplay, cutscenes — using defineScene().
---

# Scenes

A **scene** groups the active systems and actors for one game state. Swap scenes to change what runs — pause menu, gameplay, cutscene.

Scene names are a closed set: `defineScene` accepts only the names listed in `GwenSceneRegistry` once that registry is filled by the generated scene types. Until then, and in library or test code, any string is accepted.

Each `src/scenes/*.ts` file needs a `defineScene` call whose first argument is a string literal. A file with no literal throws `VITE:SCENE_NAME_UNRESOLVED`. The same literal in two files throws `VITE:SCENE_NAME_DUPLICATE` and names both paths. A file whose name starts with `_` is skipped. `mainScene` must be one of the discovered names, or `resolveMainScene` throws `VITE:MAIN_SCENE_UNKNOWN`. The Vite plugin writes `.gwen/types/scenes.d.ts` from those names in `buildStart` and from the scenes watcher. That file fills `GwenSceneRegistry`. `GwenApp.prepare` writes the same file.

In dev, a scene file added or removed rewrites `.gwen/types/scenes.d.ts` and reloads the page with `VITE:HMR_SCENE_SET_CHANGED` when the scene names or the main scene change. An edit that keeps the names and the main scene is applied in place.

::: info Auto-imports
In a GWEN project, composables are available without any `import` statement — the framework generates global type declarations at build time. You write `defineScene(...)`, `useSystem(...)`, `onEnter(...)` directly, with no import.
:::

## Setup vs Runtime

This is the most important concept in GWEN: the `defineScene` factory runs each time the scene is entered, before its `onEnter` callbacks. Everything you write directly in the factory body is the *setup phase* — you declare what that run of the scene owns.

`onEnter` and `onExit` are the *runtime phase* — `onEnter` runs after the factory at each entry, and `onExit` runs at each leave.

```ts check
import { type ActorDefinition, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, onExit, useSystem } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";

declare const PlayerActor: ActorDefinition<{ x: number; y: number }, void>;
const MovementSystem = defineSystem("MovementSystem", () => {});

export const GameScene = defineScene("game", () => {
  // ── Setup phase (at each entry, before onEnter) ──────────────────
  const player = useActor(PlayerActor); // registered — actor does not exist yet
  const move = useSystem(MovementSystem()); // registered — system does not tick yet
  void move;

  // ── Runtime phase (onEnter at each entry, onExit at each leave) ──
  onEnter(() => {
    player.spawnOnce({ x: 400, y: 530 }); // now it spawns
  });
  onExit(() => player.despawnAll()); // now it cleans up
});
```

The handles captured in setup (`player`, `move`) are available as closures in the runtime callbacks of the same entry. This declare-then-use pattern is consistent across scenes, actors, systems, and layouts.

Because the factory runs each time the scene is entered, every entry gets its own handles, but a kept scene woken by `back()` is not rebuilt: it keeps the instance it had, and the factory does not run again. A `useHook` handler fires on every navigation. The cleanups run at every leave and at `engine.stop()`. `onExit` runs first, then the cleanups, before any plugin is torn down, so plugin services are still alive. `onExit` runs on every router leave and at `engine.stop()`. What `onEnter` registers ends when the scene is left, put to sleep or stopped, after `onExit`, in every build. When several cleanups throw, all of them run and `engine.stop()` rejects with the first error.

The actors and pools that the factory asked for with `useActor()` and `useActorPool()` are alive in `onExit`, before and after an `await`: `onExit(() => save(hero.hp))` reads the hero. When a navigation leaves the scene, they end after the last `onExit`, before the systems are removed, so a system and a `useHook` of the scene still hear what an `onDestroy` sends. At `engine.stop()` they end with the cleanups. A kept scene that sleeps keeps them.

::: info Scene systems are installed at the enter
The systems of a scene are installed when the scene is entered. They start after the last `onEnter` and are removed when the scene is left. You never manage this yourself — `onEnter` / `onExit` handle actors and DOM; the framework handles system ticking.
:::

## Lifecycle Order

When navigating from scene **A** to scene **B**, callbacks fire in this order:

```
B: factory()                                     ← build the target, register its hooks
B: onPreload(event)                              ← preload the target, awaited
A: onTransitionExit({ from: 'A', to: 'B' })    ← play leave animation, awaited
   scene:beforeLeave
A: onExit()                                      ← save state, dispose layouts
A: actors and pools end                          ← those the factory asked for
   scene:leave
B: onEnter(params?)                              ← spawn actors, load layouts
   scene:enter
B: onTransitionEnter({ from: 'A', to: 'B' })    ← play enter animation, awaited
```

A same-scene re-entry leaves first: `onExit` runs, then the factory, then `onEnter`.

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

A scene factory must not call `spawn()` or `spawnOnce()` of a `useActor()` handle: it throws `CORE:SCENE_SPAWN_IN_FACTORY`. Spawn from `onEnter`. The same rule refuses `acquire()` of a pool, `load()` of a layout and a `useLayout()` that loads at once: create actors and layouts from `onEnter`.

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
| `SystemHandle.destroy()` | End the system: its `onCleanup` runs, it never comes back |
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
      // info.from: the scene left, or null at start. info.fresh: false when a kept scene wakes.
      void [index, info.from, info.fresh];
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

`params` is `undefined` when the move passed none, so read it with `params?.`.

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
| `SystemHandle.destroy()` | End the system: its `onCleanup` runs, it never comes back |
| `SystemHandle.active` | `true` if system is running |

## Next Steps

- **[Scene Navigation](/essentials/scene-navigation)** — Move between scenes with `useScenes()`.
- **[Actors](/essentials/actors)** — Create named, instance-based entities within scenes.
- **[Layouts](/essentials/layouts)** — Persistent UI layers that survive scene transitions.
- **[Hooks](/essentials/hooks)** — React to scene lifecycle events from systems.
