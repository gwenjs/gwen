---
title: '@gwenjs/audio'
description: Official plugin that plays sounds through buses on Web Audio, with 2D and 3D spatialisation. It lives in its own repository.
---

# `@gwenjs/audio`

`@gwenjs/audio` is an official plugin. It plays sounds through named buses on one Web Audio context per engine. It pans a sound in 2D and positions it in 3D from the listener camera. `useSound` plays a sound from an actor, a system, or `onEnter` and `onExit`. An actor's sound stops when the actor is despawned.

The plugin lives in its own repository, [gwenjs/audio](https://github.com/gwenjs/audio). Its API reference, guide and error codes are on its own site: [gwenjs.github.io/audio](https://gwenjs.github.io/audio/).

## Install

```bash
gwen add @gwenjs/audio
```

The command installs `@gwenjs/audio` and lists it in `modules` of `gwen.config.ts`. The build then adds the plugin to the bundle. A project that does not list it ships no audio code.

```bash
pnpm add @gwenjs/audio
```

## Peer dependencies

`@gwenjs/core`, `@gwenjs/kit` and `@gwenjs/schema` are peer dependencies. Install them at the versions your project already uses.

## Headless

With no `AudioContext` (Node, tests), `play()` starts nothing and throws nothing. To run a scene that uses audio refs headless, give the assets plugin a stub loader: see the [headless audio recipe](https://gwenjs.github.io/assets/api/#headless-audio).

## Errors

Every error of the plugin has a code that starts with `AUDIO:`. The codes are documented on the plugin site: [gwenjs.github.io/audio/api/errors](https://gwenjs.github.io/audio/api/errors). This site lists the prefix in [Errors](./errors.md#namespaces).
