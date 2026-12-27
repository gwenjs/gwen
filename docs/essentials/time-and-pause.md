---
title: Time and Pause
description: engine.time, holds by reason, timeScale, useTimer, scope clocks, the hidden-tab hold and headless engines.
---

# Time and Pause

The engine owns time. `engine.time` holds the step, the speed, and the **holds** that stop the simulation.

A pause is a hold. Slow motion is `timeScale`. They are two separate settings.

## engine.time

| Member | What it is |
|---|---|
| `deltaTime` | Simulation time of the current step, in seconds. `0` while a hold is live. |
| `realDeltaTime` | Real time of the current hook pass: capped raw frame time, no `timeScale`, no hold. |
| `timeScale` | Simulation speed. A change emits `engine:timescale`. |
| `simulationPaused` | `true` while at least one hold is live. |
| `simulationHoldReasons` | The reason of each live hold, oldest first. |
| `holdSimulation(reason?)` | Start a hold. Returns the function that releases it. |
| `pausable` | `false` makes every hold a no-op. |
| `pauseWhenHidden` | `false` keeps the simulation running while the tab is hidden. |

## Holds

A hold has a reason. The reason is one of:

- `game`: the default of `holdSimulation()`.
- `navigation`: a scene change is in progress.
- `overlay`: a modal overlay is open.
- `hidden`: the tab is hidden.
- `hmr`: a hot reload is in progress.
- a custom string, for your game or your plugin.

Holds add up. The simulation resumes when the last one is released.

Under a hold there is no simulation step: `deltaTime` is `0` and physics events are not dispatched. `onUpdate` callbacks still run each frame, with `dt` `0`. The interpolation alpha stays constant.

A held pass commits no history, so what is already drawn does not move. An actor spawned during a hold is drawn at its place from the next picture, and stays there until the hold ends.

```ts check
import { useEngine } from "@gwenjs/core";
import { defineScene } from "@gwenjs/core/scene";

declare function onDialogClosed(fn: () => void): void;

export default defineScene("Dialog", () => {
  const engine = useEngine();
  const release = engine.time.holdSimulation("dialog");
  onDialogClosed(() => {
    release();
  });
});
```

`holdSimulation` throws `CORE:FEATURE_DISABLED` when the build has the feature `simulationHold` off. See [Build Flags](/advanced/build-flags).

## timeScale

`timeScale` is the speed of the simulation. A pause never writes `timeScale`. A game that runs at `0.25` for slow motion comes back to `0.25` when the pause ends.

`timeScale` `0` makes the step `0`. It is not a pause: no hold is live, and `simulationPaused` stays `false`. To pause, use a hold. See [The Engine](/essentials/engine) for `timeScale` and the step.

## Scopes and clocks

A covered or sleeping scope skips its update phases and still renders. `onRender` keeps running, so the frozen scene stays on screen under a modal overlay.

The halt cascades to what the scope owns: actors, pools, timers and tweens. A timer or a tween follows the clock of its owning scope. It stands still while the scope is halted and ends with the scope.

An overlay on top of a modal runs on the real clock, capped by `maxDeltaSeconds`. See [Scene Navigation](/essentials/scene-navigation) for overlays.

## useTimer

`useTimer(seconds, fn, options?)` calls `fn` once `seconds` of scope time have passed. With `{ repeat: true }` it calls `fn` every `seconds`. It returns a handle with `remaining`, `done` and `cancel()`.

Import it from `@gwenjs/core/system`, never from the `@gwenjs/core` root.

```ts check
import { defineScene } from "@gwenjs/core/scene";
import { onUpdate, useTimer } from "@gwenjs/core/system";

declare function spawnWave(): void;
declare function showCountdown(seconds: number): void;

export default defineScene("Arena", () => {
  const wave = useTimer(10, () => spawnWave(), { repeat: true });
  onUpdate(() => {
    showCountdown(wave.remaining);
  });
});
```

With no current scope, a timer runs on the engine clock until it fires or is cancelled.

## Steps in order

`useSequence(steps, options?)` from `@gwenjs/core/tween` runs steps one after the other. A step is a function, a `{ wait }` in seconds or a tween. With `{ repeat: true }` the first step follows the last one.

```ts check
import { defineActor, definePrefab, onEnable, onStart } from "@gwenjs/core/actor";
import { useSequence } from "@gwenjs/core/tween";

declare function fire(shots: number): void;

export const Turret = defineActor(definePrefab([]), () => {
  const volley = useSequence(
    [() => fire(3), { wait: 1 }, () => fire(5), { wait: 2 }],
    { repeat: true },
  );
  onStart(() => volley.play());
  onEnable(() => volley.play());
  return { ceaseFire: () => volley.reset() };
});
```

Nothing starts before `play()`.

- A pause stops the sequence: under a hold, in a covered or sleeping scene, or after `scope.pause()`, it stands still, then goes on. A wait counts game time only.
- `reset()` stops the sequence and goes back to the first step.
- `play()` restarts it from the first step. There is no resume.

## A delay in each life

A `useSequence` or a `useTimer` made in an actor factory ends with its actor. When the actor goes back to its pool:

- a factory timer is cancelled: `done` is `true`, with `repeat` too;
- a factory sequence is reset: it stays silent until `play()`.

So a factory timer does not serve the next life. For a delay in each life, use a sequence: call `play()` in `onStart` for the first life and in `onEnable` for the next ones.

```ts check
import { defineActor, definePrefab, onEnable, onStart } from "@gwenjs/core/actor";
import { useSequence } from "@gwenjs/core/tween";

declare function explode(): void;

export const Bomb = defineActor(definePrefab([]), () => {
  const fuse = useSequence([{ wait: 3 }]);
  fuse.onComplete(() => explode());
  onStart(() => fuse.play());
  onEnable(() => fuse.play());
});
```

A paused scope only freezes them: they go on after. Scene and system timers do not change.

## Hidden tab

When the tab is hidden, the engine holds the simulation with the reason `hidden`. It releases the hold when the tab is visible again. A return takes at most one step.

To opt out for the whole build, set `features.hiddenHold: false` in `gwen.config.ts`. Set `engine.time.pauseWhenHidden = false` to keep the simulation running at run time.

```ts check
// gwen.config.ts
import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  features: { hiddenHold: false },
});
```

## Headless engines

Holds are a no-op when `engine.time.pausable` is `false`. Use it on a server or a headless engine: an overlay opens and the simulation continues.
