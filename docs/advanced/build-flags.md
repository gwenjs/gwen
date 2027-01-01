---
title: Build Flags
description: The features key of gwen.config.ts, the table of engine flags, the scan rules and the errors a wrong setting gives.
---

# Build Flags

A build flag removes a part of the engine from your bundle when your game does not use it. GWEN decides each flag from your code, so you rarely set one by hand.

## The features key

`features` is a typed key of `gwen.config.ts`. Each name is an engine flag, or a flag a module declares.

```ts
// gwen.config.ts
export default defineConfig({
  features: { sceneHistory: true, hiddenHold: false },
});
```

- Absent: the build decides from the code and the modules it bundles.
- `true`: the flag is always in the build.
- `false`: the flag is never in the build. A use of it is a build error.

An unknown name is `APP:CONFIG_INVALID`. Two modules that disagree on a core build or share a `configKey` give `APP:CONFIG_CONFLICT`. In the dev server a flag is on unless the config says `false`.

## Flag table

| Flag | Turned on by | Cost |
|---|---|---|
| `scenes` | any `defineScene`, a `src/scenes` folder, or any scene feature | not quoted |
| `sceneNavigation` | a use of the navigator, such as `useScenes()` | not quoted |
| `sceneStack` | the option `overlay` on `defineScene` | +745 gzip (scene-lean) |
| `sceneKeepAlive` | the option `keepAlive` on `defineScene` | +1364 gzip (scene-lean) |
| `sceneGuards` | the option `canEnter` on `defineScene` | +304 gzip (scene-lean) |
| `scenePreload` | the option `preload`, or a call of `onPreload` | +646 gzip |
| `sceneHistory` | `push` or `back` on a navigator | +467 gzip |
| `simulationHold` | the name `holdSimulation`; forced by `hiddenHold` and by `scenes` | not quoted |
| `hiddenHold` | the config only: it is on by default, `false` opts out | −164 gzip when off |
| `prefabInit` | the option `init` on `definePrefab` | +506 gzip (one actor that spawns) |
| `actorWithoutPrefab` | a `defineActor` that has, or can have, no prefab | +455 gzip (a game that uses the form) |
| `actorPlace3d` | `spawn`, `acquire`, `placeActor` or `useChildren().add` with a place whose `at` has, or can have, three numbers | +590 gzip (a game that uses the form) |
| `zones` | the import of `@gwenjs/core/zone` | no zone code without the import |
| `tweens` | the import of `useTween` or `useSequence` from `@gwenjs/core/tween` or `#gwen/tween`, or `modules: [tween()]`; in doubt, the service `"tween:manager"` | −2083 gzip when off |
| `physics3dMeshWorker` | the import of `useMeshCollider` from `@gwenjs/physics3d`; in doubt, `usePhysics3D` or the service `"physics3d"` | −5907 gzip when off, and no second WASM file |

Costs are gzip bytes. The rows `scenePreload`, `sceneHistory` and `hiddenHold` are measured on the `hello-light` example. The rows `sceneStack`, `sceneKeepAlive` and `sceneGuards` are measured on the `scene-lean` fixture: the build with every flag on minus the build with that flag off. The row `prefabInit` is measured the same way on a scene that spawns one actor with `useActor`: the build with `features: { prefabInit: true }` minus the default build. The row `tweens`, a flag of the tween module, is measured on the `hello-3d` example: the default build against the build with `features: { tweens: true }`. The row `physics3dMeshWorker`, a flag of the physics3d module, is measured on the `hello-3d` example. The row `actorWithoutPrefab` is measured on the `hello-3d` example with its one actor written with no prefab. The row `actorPlace3d` is measured on the `hello-3d` example with its one actor written with no prefab: the build with `features: { actorPlace3d: true }` minus the default build. With no actor without a prefab in the game, this flag adds nothing. A flag with no number has no measured cost to quote.

With `physics3dMeshWorker` off, no worker builds big meshes: a mesh of 500 triangles or more that the physics service gets is built at once on the main thread, as a small one is, and a baked `.bin` still loads. A game that imports `preloadMeshCollider` keeps the worker file.

There is no scope flag. The lean path for a game with one scene is the build with `sceneNavigation` off.

A coded error in production when a flag is off costs +241 gzip.

## The three rules

1. A doubtful use turns the flag on, with a build note only when you can act on it: only when the build cannot read something in your own code, such as options in a variable, a spread, a computed key or a function used as a value. The note gives the file, the line and the reason. There is none for a doubt in `node_modules/` or in a virtual module, for a service whose key you write, such as `useService("x")`, for an import that a module marks `doubt`, for a `method` rule of a module (a method name, on any object), or for a feature your config sets to `true`. A linked package counts as your own code. With `engine.debug: true` in `gwen.config.ts`, or `gwen({ debug: true })`, the build prints one note for each doubted feature and file, all of these included, except a feature set to `true`.
2. `features.x: false` with a use is a build error with the file and line: `VITE:FEATURE_OFF`. It fires in dev and in build. A use in a linked plugin is told in dev and in build. A use in a pre-bundled plugin is told by the build only. Under `false`, a use the build cannot read is a warning with file and line: the code is left out, the build passes. For `x[name](…)` of a `method` rule it does not warn: `engine.debug: true` lists it.
3. A disabled path reached at run time throws in dev and in prod: `CORE:FEATURE_DISABLED`.

In an installed package, a use counts only when the game reaches the function that holds it: code that runs when the module loads, and what your code, or a live function, takes from it. Where the build cannot tell, such as `eval`, CommonJS, `treeshake: false` or `treeshake.annotations: false`, the whole module counts, as rule 1 says. So under `false`, a use the game does not reach is no error and no warning in a build, but the dev server still refuses it in a linked package.

A name that an import renames, such as `useService as l` in a built package, counts only where it means that import: a param or a local with the same name turns nothing on. Where the build cannot tell, rule 1 applies.

An option counts only as the third argument of a call that resolves to `defineScene`. A bare property name is never a use.

## Errors

| Code | When |
|---|---|
| `VITE:FEATURE_OFF` | A feature set to `false` is still used. See [VITE:FEATURE_OFF](/api/errors#vite-feature-off). |
| `CORE:FEATURE_DISABLED` | A disabled path is reached at run time. See [CORE:FEATURE_DISABLED](/api/errors#core-feature-disabled). |
| `APP:CONFIG_INVALID` | `features` holds an unknown name or a wrong value. See [APP:CONFIG_INVALID](/api/errors#app-config-invalid). |
| `APP:CONFIG_CONFLICT` | Two modules conflict on a core build or a `configKey`. See [APP:CONFIG_CONFLICT](/api/errors#app-config-conflict). |
| `VITE:FEATURE_SCAN_TIMEOUT` | The scan of the build made no progress for 30 s. See [VITE:FEATURE_SCAN_TIMEOUT](/api/errors#vite-feature-scan-timeout). |

See [Time and Pause](/essentials/time-and-pause) for `simulationHold` and `hiddenHold`, and [Scene Navigation](/essentials/scene-navigation) for the scene flags.
