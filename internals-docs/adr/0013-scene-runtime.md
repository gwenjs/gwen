# ADR 0013 — Scene runtime rules

## Status

Accepted. Records the rules of the scene runtime plan (epic #1234, ticket #1242). It holds rules only: no type and no code. The tickets of the plan cite it.

## Four owners

| Owner | Owns | Does not own | Lives in |
|---|---|---|---|
| Engine time (`engine.time`) | Simulation step, `timeScale`, holds by reason, real delta time | Which scene runs | core, layer `engine`; type `GwenEngineTime` in schema |
| Scene runtime (one per engine) | Scene instances, the overlay stack, sleeping scenes, the request queue, dormancy of a sleeping scene's entities | Time. It asks the engine for a hold | core, layer `scene` |
| Navigator (`useScenes()`) | The decision: which request is accepted. History, guards, rollback | Any life cycle. It is a thin face of the runtime | core, layer `scene`; type `GwenSceneNavigator` in schema |
| Hooks `scene:*`, `engine:*`, `zone:status` | Nothing. They notify | The mechanism | names and payloads in schema |

Time rules:
- A hold is separate from `timeScale`. A pause never writes `timeScale`.
- A hold carries a reason: `game`, `navigation`, `overlay`, `hidden`, `hmr`, or a custom string.
- Under a hold there is no simulation step, no physics event dispatch, and the interpolation alpha stays constant.
- On an engine with `pausable = false` a hold is a no-op. An overlay opens and the simulation continues.
- The scene runtime never owns time. It calls `engine.time.holdSimulation(reason)` downward.

## Gates

A hook notifies. It owns no mechanism. There is one exception: the runtime awaits four hooks. They are the gates:
- `scene:preload`: it can fail a navigation. A failure keeps the current scene.
- `scene:beforeLeave`
- `scene:transition:leave`
- `scene:transition:enter`

These four are the only gates. Every other hook only notifies: the runtime does not wait for it and its result changes nothing.
No existing hook is renamed.

## Scope states

A scope has one of four states:
- `active`: its handlers run.
- `covered`: it is under a modal. Its update phases are skipped. Render and events still run.
- `asleep`: a kept scene. No handler runs.
- `dormant`: paused on its own. No handler runs.

A halt cascades to the scopes the halted scope owns: actors, pools, timers and tweens.
A timer or a tween follows the clock of its owning scope. An overlay on a modal runs on the real clock, capped by `maxDeltaSeconds`.

Dormancy belongs to core. Every entity a scene scope owns goes dormant when the scene sleeps, factory entities included. Physics bodies, 2D and 3D, are disabled with their velocity kept.
Limits:
- An entity with no component row cannot be dormant.
- An entity spawned by a global system stays awake. The owner is the scope that spawned it.

## Ownership

The scope that creates a resource owns it: actors, pools, layouts, tweens, timers, hooks, systems and plugin resources.
A satellite writes `getCurrentScope()?.onCleanup(fn)` through `@gwenjs/kit`. There is no `onCleanupIfActive` at the core root.

## Entry scope

What `onEnter` creates lives until the next `onExit`. A second `onEnter` of a kept scene does not stack a second timer on the first.

## Flags

The build flags follow these rules:
- One plugin, `gwen:features`, scans the real module graph with the AST, `node_modules` included. A value is decided after every module is read.
- When the scan cannot decide, doubt turns a flag on. The doubt is reported with file and line.
- A feature set to `false` and used is a build error `VITE:FEATURE_OFF`, with file and line, in dev and in build.
- A disabled path reached at run time is the error `CORE:FEATURE_DISABLED`, in dev and prod.
- An undefined flag reads as on: a flag with no `define` is on.
- The core plugin knows engine features only. A module declares its own flags and rules. It knows no satellite flag.
- The build never hangs. A timeout with a coded error is required.
- A zone is not a scene. The flag of zone code is the import: zone code is reached only from the `./zone` entry of `@gwenjs/core`.

## Dependency direction

ADR 0008 holds: only `@gwenjs/app` and `@gwenjs/vite` import `@gwenjs/core`. Everything else uses `@gwenjs/schema`, `@gwenjs/kit` and the `#gwen/*` aliases. Imports go down only, as in ADR 0009.
- schema depends on nothing. It holds the shared words: `GwenEngineTime`, `GwenHoldReason`, the scope state, `GwenSceneNavigator`, the hook names, the feature types and the zone types.
- Core `context` (scope, halt, ownership) depends on schema. Scene, actor, tween and timer all need pause and ownership below them.
- Core `engine` depends on `context` and schema. The loop owns the step. Scenes ask it for holds.
- Core `scene` (runtime, navigator) depends on `actor`, `engine`, `context` and schema. No lower layer imports it.
- Zones are child scopes of a scene scope. The scene runtime imports nothing from zones.
- Satellites reach scopes through `@gwenjs/kit`, never through the core root.
