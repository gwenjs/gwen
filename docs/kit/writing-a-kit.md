---
title: Writing a Kit
description: Build a small kit of coins, check it, and install it in a game that plays.
---

# Writing a Kit

A kit is a superset of plugins, with its own composables and helpers. It lets everyone use what they want, how they want. This page builds `coins-kit`, whose names take the prefix `coins:`.

## The kit {#kit}

The manifest says it is a kit (`gwen.type`) and gives its prefix (`hookNamespace`). A coin is a physics sensor, so `@gwenjs/physics2d` is a required peer. The root, `src/index.ts`, holds a plugin, its composables and the rule of a coin: it draws nothing, so it works with any renderer. A ready actor has its own entry, `src/coin.ts`, which draws with `#gwen/visual`: the kit names no renderer, and `src/visual.d.ts` gives the types. `src/module.ts` brings physics2d, and a renderer in an optional slot. The slot name `renderer` is public: renaming it breaks games. With a `tsconfig.json`, `pnpm run build` writes `dist`.

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/kit/package.json [package.json]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/index.ts [src/index.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/coin.ts [src/coin.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/visual.d.ts [src/visual.d.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/module.ts [src/module.ts]
:::

## The game config {#config}

In a Vite project with the `gwen()` plugin, one line brings the kit, physics2d and `@gwenjs/renderer-html`. A game without `@gwenjs/renderer-html` writes `coins({ modules: { renderer: false } })`. `coins-kit/coin` then needs another module that [implements `visual`](/kit/custom-module#contract-entries): with none, do not import it, and call `useCoinPickup()` from your own actor. The `visual` entry of `@gwenjs/renderer-html` is not released yet.

<<< @/../packages/integration/tests/fixtures/first-kit/game/gwen.config.ts

## A scene that plays {#scene}

The hero walks right and takes one coin: the count of the kit goes from 0 to 1, and the other coin stays.

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/game/src/scenes/level.ts [src/scenes/level.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/game/src/actors/Hero.ts [src/actors/Hero.ts]
:::

## Stay open {#open}

A game changes a kit in four ways. The files below go over the game above.

### A parameter {#parameter}

`worth` is what one coin counts. It is 1 by default.

<<< @/../packages/integration/tests/fixtures/first-kit/open/gwen.config.ts

### An event {#event}

The kit emits `coins:taken` with the count after each coin. The scene listens:

<<< @/../packages/integration/tests/fixtures/first-kit/open/src/scenes/level.ts

### A returned value {#returned}

`useCoins()` returns the purse. The door of the game reads it and opens:

<<< @/../packages/integration/tests/fixtures/first-kit/open/src/actors/Door.ts

### A shared entry {#shared}

`Score` writes with `#gwen/hud`, as `Coin` draws with `#gwen/visual`. A module of the game must implement `hud`.

<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/score.ts

## Split the entries {#entries}

`useCoinShake(camera)` imports `@gwenjs/camera-core`, an optional peer of the kit. So it has its own entry, `coins-kit/shake`:

<<< @/../packages/integration/tests/fixtures/first-kit/kit/src/shake.ts

Now export everything from one file, a barrel, as the root of the kit:

<<< @/../packages/integration/tests/fixtures/first-kit/barrel/all.ts

A game where the kit cannot resolve `@gwenjs/camera-core` no longer builds, even if it shakes nothing. The plugin comes from the root, and the root now imports the camera. The error names the package. With split entries, the same game builds.

## Leave the kit {#leave}

A game leaves the kit in four steps. After each one, `vite build` passes and the game plays. It can stop at any step.

### 1. A setting {#setting}

Change the numbers first:

<<< @/../packages/integration/tests/fixtures/first-kit/open/gwen.config.ts

### 2. Your actor {#actor}

Write your coin with the rule of the kit, and spawn it in place of `Coin`:

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/leave/2-actor/src/actors/MyCoin.ts [src/actors/MyCoin.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/leave/2-actor/src/scenes/level.ts [src/scenes/level.ts]
:::

### 3. Your scene {#own-scene}

Place your coins and write your own score:

<<< @/../packages/integration/tests/fixtures/first-kit/leave/3-scene/src/scenes/level.ts

### 4. No kit {#no-kit}

Write the rule yourself, with the same hook name: the scene does not change. Bring physics2d and the renderer in the config, and take `coins-kit` out of `package.json`:

::: code-group
<<< @/../packages/integration/tests/fixtures/first-kit/leave/4-no-kit/src/actors/MyCoin.ts [src/actors/MyCoin.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/leave/4-no-kit/gwen.config.ts [gwen.config.ts]
<<< @/../packages/integration/tests/fixtures/first-kit/leave/4-no-kit/package.json [package.json]
:::

## Check the kit {#check}

Add `@gwenjs/plugin-conformance` to `devDependencies`, at an exact version. Build, then run `pnpm exec gwen-conformance check --profile kit`. It reports `0 findings` once the kit also has `public-api.snap.json` (the public names, written by the same command with `--write`), a `README.md` that names each of them, and its `LICENSE`. A kit repository adds more, such as a test file and a CI job: see [Plugin conformance](/kit/plugin-conformance). To ship the kit compiled, see [Publish a Kit](/kit/publish-a-kit).

## Install it {#install}

GWEN v1 packages are not on npm yet. `pnpm pack` makes the tarball of the kit. The game installs it with tarballs of the GWEN packages, packed from the GWEN repository with a `1.x` version (the repository still says `0.x`), and points `pnpm.overrides` to them. It lists the kit and the peers the kit needs. With `strict-peer-dependencies=true` and `auto-install-peers=false`, a game that leaves physics2d out does not install: `missing peer @gwenjs/physics2d`. Strict mode also reports `@emnapi/core` and `@emnapi/runtime`, peers deep under `@gwenjs/vite`: put `@emnapi/*` in `pnpm.peerDependencyRules.ignoreMissing`. Also set `dedupe-peer-dependents=false`: without it, pnpm 10 looks on npm for a peer of `@gwenjs/camera-core` and stops.

<<< @/../packages/integration/tests/fixtures/first-kit/game/package.json
