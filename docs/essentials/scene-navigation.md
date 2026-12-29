---
title: Scene Navigation
description: Move between scenes with useScenes, replace, push, back and close, overlays, kept scenes, guards and typed params.
---

# Scene Navigation

`useScenes()` returns the **navigator**. It moves the game from one scene to another: the next level, a pause menu, a house and the town around it.

> Scenes are declared with `defineScene()`. See [Scenes](/essentials/scenes).

## Four moves

Every move returns a promise of one `NavigationResult`.

| Call | What it does |
|---|---|
| `scenes.replace(name, params?, { clearHistory? })` | Enter `name` in place of the current scene. |
| `scenes.push(name, params?)` | Open an overlay, or enter `name` and keep the current scene in the history. |
| `scenes.back()` | Close the top overlay, else go back one history entry. |
| `scenes.close(name)` | Close the overlay `name`, on top or not. |

The navigator also reads the state: `current` (the base scene, or `null`), `stack` (base scene, then open overlays, bottom first), `entries` (each live scene with its kind and state), `history` and `kept`.

A request is applied after the calling code returns, one at a time. The last request wins: the earlier one resolves `superseded`. Two identical requests in a row share one entry.

## Next level

Two files. `Level1` replaces itself by `Level2` when the goal is reached. `goalReached()` stands for your game rule.

```ts check
import { defineScene, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function goalReached(): boolean;

// src/scenes/Level1.ts
export default defineScene("Level1", () => {
  const scenes = useScenes();
  onUpdate(() => {
    if (goalReached()) scenes.replace("Level2");
  });
});
```

```ts check
import { defineScene, onEnter } from "@gwenjs/core/scene";

// src/scenes/Level2.ts
export default defineScene("Level2", () => {
  onEnter((_params, info) => {
    // info.from is "Level1".
    void info.from;
  });
});
```

## Pause menu

The reference example: two files. The `Level` scene opens `Pause`. The `Pause` scene is a modal overlay and closes itself. `pausePressed()` stands for your input read.

```ts check
import { defineScene, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function pausePressed(): boolean;

// src/scenes/Level.ts
export default defineScene("Level", () => {
  const scenes = useScenes();
  onUpdate(() => {
    if (pausePressed()) scenes.push("Pause");
  });
});
```

```ts check
import { defineScene, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function pausePressed(): boolean;

// src/scenes/Pause.ts
export default defineScene("Pause", () => {
  const scenes = useScenes();
  onUpdate(() => {
    if (pausePressed()) scenes.back();
  });
}, { overlay: "modal" });
```

While `Pause` is open, the scenes under it run no update. Closing it wakes them again.

## Overlays

`overlay` opens a scene over the current one instead of replacing it.

- `"modal"` holds the simulation and covers every scene under it.
- `"passthrough"` leaves the game running, for a HUD.

A scene you enter draws its actors at their place from its first picture, also when no step ran since the change: after `replace`, `push` or `back`, when an overlay opens, and for the first scene. An actor of a kept scene, drawn before the `push` and moved by `onEnter`, goes to its new place at the next step. An actor created while its scene plays shows its own place or nothing on its first picture, never the place of another one. An actor spawned during a hold is drawn at its place from the next picture, and stays there until the hold ends, even if its transform moves. To move an object in a pause menu, move it in the `onUpdate` of an actor or scene of the `"modal"` overlay, where `dt` is real, and draw it yourself. With renderer-three, use a function in `useThree({ pose: (anchor) => ... })`; with renderer-html, call `html.syncWorldPosition(x, y)` with no `follow`.

You can have at most 8 overlays open, the base scene not counted. A ninth `push` resolves `too-deep`. Pushing an overlay that is already open resolves `already-open`.

`replace` closes every overlay, then enters the new scene alone. A HUD opened with `scenes.push("Hud")` is pushed again by the next level. Use `scenes.close("Hud")` to remove it on its own.

## Params

Pass params as the second argument. Read them in the factory with `self.params`, or in `onEnter`, which gets the same object, with the scene that was left and whether the instance is new. What `onEnter` registers ends when the scene is left, put to sleep or stopped, after `onExit`, in every build.

```ts check
import { defineScene, onEnter, useScenes } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";

declare function buildLevel(index: unknown): void;
declare function goalReached(): boolean;

// One scene for many levels: the params say which one to build.
export default defineScene("Level", (self) => {
  const scenes = useScenes();
  buildLevel(self.params?.index);
  onEnter((params, info) => {
    // params is self.params. info.from: the scene left, or null at start.
    // info.fresh: false when a kept scene wakes.
    void [params, info.from, info.fresh];
  });
  onUpdate(() => {
    // Next level: a fresh instance, no tick of the old one.
    if (goalReached()) scenes.replace("Level", { index: 2 });
  });
});
```

`self.params` and `params` are `undefined` when the move passed none, so read them with `?.`. `GwenSceneParams` below types the call side.

Declare the params of each scene in `GwenSceneParams` and the calls are type-checked:

```ts check
declare module "@gwenjs/schema" {
  interface GwenSceneParams {
    Level: { index: number };
  }
}
```

## Kept scenes

`keepAlive: true` puts a scene to sleep on `push` instead of destroying it. `back()` wakes the same instance: no tick while it sleeps, its entities stay as they were. `onExit` receives `{ to, kept }` and `onEnter` receives `fresh: false` on the wake.

A kept scene lives as long as its history entry. A plain `replace` from the house keeps the town: its entry stays below the new scene and `back()` wakes it. `replace(name, params, { clearHistory: true })` drops the history and destroys the town. At most 4 scenes are kept: past 4, the oldest is destroyed, and a `back()` to it builds it again. `keepAlive` does not combine with `overlay` (`CORE:SCENE_KEEPALIVE_OVERLAY`).

`back()` returns no value to the scene it goes back to. A house hands a result to the town through shared game state.

## Guards and preload

`canEnter` runs before a scene is entered by `push`, `replace` or `back`. Return `true`, `deny(message)` or `redirect(scene, params?)`. A guard may redirect 8 times at most in one navigation, then the call rejects with `CORE:SCENE_GUARD_LOOP`.

```ts check
import { defineScene, deny } from "@gwenjs/core/scene";

export default defineScene("Vault", () => {}, {
  canEnter: () => deny("The vault is locked."),
});
```

The target is built before the current scene is left, in every build. `preload` runs once, right after that build and before the current scene is left. A rejected preload keeps the current scene and rejects the call with `CORE:SCENE_PRELOAD_FAILED`.

## Results and errors

`ok: true` carries the entered `scene` and the scene it was entered `from`. `ok: false` carries a `reason`, and `message` for `denied`:

| `reason` | When |
|---|---|
| `denied` | `canEnter` returned `deny(message)`. |
| `superseded` | A later request replaced this one. |
| `stopped` | The engine stopped before the move ended. |
| `empty-history` | `back()` with no overlay and no history entry. |
| `already-open` | `push` of an overlay that is open. |
| `not-open` | `close` of an overlay that is not open. |
| `too-deep` | `push` of a ninth overlay. |

For `close`, and for a `back()` that closes an overlay, `scene` is the scene now on top and `from` is the overlay closed.

```ts check
import type { NavigationResult } from "@gwenjs/schema";

function describe(result: NavigationResult): string {
  return result.ok ? `entered ${result.scene}` : `refused: ${result.reason}`;
}
```

A refusal is a result. A programming mistake rejects the promise instead:

- [`CORE:SCENE_UNKNOWN`](/api/errors#core-scene-unknown): the name is not a registered scene.
- [`CORE:SCENE_REPLACE_OVERLAY`](/api/errors#core-scene-replace-overlay): `replace` targeted an overlay scene.
- [`CORE:SCENE_NAV_AWAIT_IN_HANDLER`](/api/errors#core-scene-nav-await-in-handler): a navigation was awaited inside `onEnter` or `onExit`.

If a scene fails to enter, the previous one is entered again. A cleanup that throws while a scene is left is reported on the error bus, and the move goes on. Do not `await` a navigation inside `onEnter` or `onExit`: call it and let the result go.

## Next Steps

- **[Scenes](/essentials/scenes)**: lifecycle and transition animation hooks.
- **[Systems](/essentials/systems)**: navigate from inside systems.
- **[Hooks](/essentials/hooks)**: react to `scene:enter` and `scene:leave` events.
