---
title: Quick Start
description: Get a GWEN project running in under five minutes.
---

# Quick Start

The fastest way to start a GWEN project is with the `gwen init` command. In seconds, you'll have a working game template with all the tooling set up.

## Prerequisites

- **Node.js 22 (≥ 22.18.0) or Node.js ≥ 24.3.0** and **pnpm 8+**
- No Rust required—WASM ships pre-compiled in npm packages

::: tip
If you don't have pnpm, install it globally: `npm install -g pnpm`
:::

## Create a Project

v1 is not on npm yet: the project made by the published CLI (0.1.0) does not install.

```sh
pnpm dlx @gwenjs/cli init my-game
cd my-game
pnpm install
pnpm dev
```

Open `http://localhost:3000` to play your first game.

## Project Layout

The scaffold creates a structured game project:

```
my-game/
├── gwen.config.ts           # Build config (modules, engine options)
├── package.json
├── tsconfig.json
├── oxlint.json
├── .oxfmtrc.json
├── README.md
└── src/
    ├── components/          # defineComponent() definitions
    │   └── Game.ts
    ├── systems/             # defineSystem() implementations
    │   ├── Collision.ts
    │   ├── Input.ts
    │   ├── Movement.ts
    │   ├── Render.ts
    │   └── Spawn.ts
    ├── scenes/              # defineScene() definitions
    │   ├── GameScene.ts
    │   ├── MenuScene.ts
    │   └── PauseScene.ts
    ├── actors/              # defineActor() — instance-based entities
    │   ├── Asteroid.ts
    │   └── Player.ts
    ├── prefabs/             # definePrefab() — reusable templates
    │   ├── Asteroid.ts
    │   ├── Bullet.ts
    │   └── Player.ts
    ├── plugins/             # your own plugins
    ├── assets/              # game assets
    └── utils/               # shared helpers
```

## Build Configuration — `gwen.config.ts`

Define engine options at build time:

<<< @/../examples/hello-light/gwen.config.ts#config{ts}

## Your First Component

A component is a piece of data. Let's define a `Position` component:

**src/components/Position.ts**

<<< @/../examples/hello-light/src/components/Position.ts{ts}

## Your First System

Systems iterate over entities and update them each frame.

**src/systems/Movement.ts**

<<< @/../examples/hello-light/src/systems/Movement.ts{ts}

## Your First Scene

**src/scenes/GameScene.ts**

<<< @/../examples/hello-light/src/scenes/GameScene.ts{ts}

## Run It

```sh
pnpm dev
```

Open your browser. You should see your game running—the Movement system updates positions every frame, and you're seeing the result rendered.

## Next Steps

- **[Installation](/guide/installation)** — Add GWEN to an existing project.
- **[Project Structure](/guide/project-structure)** — Understand the anatomy of a GWEN project.
- **[The Engine](/essentials/engine)** — Learn engine config and bootstrap.
- **[Components](/essentials/components)** — Design component schemas.
- **[Systems](/essentials/systems)** — Master system queries and lifecycle hooks.
