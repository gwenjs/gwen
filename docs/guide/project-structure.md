---
title: Project Structure
description: Overview of a typical GWEN project layout.
---

# Project Structure

Understanding how a GWEN project is organized helps you write code that scales and stays maintainable. Here's a typical structure and what each directory does.

## Typical Layout

```
my-game/
├── gwen.config.ts           # Framework + engine configuration
└── src/
    ├── components/          # defineComponent() — ECS data definitions
    │   └── Position.ts
    ├── systems/             # defineSystem() — game logic
    │   └── Movement.ts
    ├── scenes/              # defineScene() — scene definitions
    │   └── GameScene.ts
    ├── actors/              # defineActor() — instance-based game objects
    │   └── Player.ts
    ├── prefabs/             # definePrefab() — entity templates
    │   └── Bullet.ts
    ├── plugins/             # definePlugin() — local plugins
    ├── modules/             # defineGwenModule() — local modules
    ├── assets/              # images, audio, fonts...
    └── utils/               # shared helpers
```

::: info Auto-generated files
GWEN makes `index.html` and `main.ts`: a game needs neither. To set a title, an icon or a font, write your own `index.html` at the root of the game. `gwen dev` shows it, and `gwen build` publishes it.
:::

The page GWEN makes fills the window, with no margin and no scroll bar. Any CSS of the game wins over its `@layer gwen`. An `index.html` of your own is served as you write it, so give it the same head:

```html
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  @layer gwen {
    html,
    body {
      margin: 0;
      height: 100%;
    }
  }
</style>
```

Without a height, a `body` that holds only the layers of the renderers is 0 high and [nothing is drawn](/rendering/screen#the-root-needs-a-size).

## Directory Purposes

### `gwen.config.ts` — Configuration

Declares modules and engine options at build-time:

```typescript check
import { defineConfig } from '@gwenjs/app'
import physics2d from '@gwenjs/physics2d/module'

export default defineConfig({
  modules: [physics2d()],
  engine: {
    maxEntities: 10_000,
  },
})
```

### `src/components/` — Component Definitions

Each file defines one or more component schemas. Components are data containers attached to entities.

**src/components/Position.ts**
```typescript check
import { defineComponent, Types } from '@gwenjs/core'

export const Position = defineComponent({
  name: 'Position',
  schema: {
    x: Types.f32,
    y: Types.f32,
  },
})
```

**src/components/Velocity.ts**
```typescript check
import { defineComponent, Types } from '@gwenjs/core'

export const Velocity = defineComponent({
  name: 'Velocity',
  schema: {
    x: Types.f32,
    y: Types.f32,
  },
})
```

**src/components/Health.ts**
```typescript check
import { defineComponent, Types } from '@gwenjs/core'

export const Health = defineComponent({
  name: 'Health',
  schema: {
    hp: Types.f32,
  },
})
```

Use `src/components/index.ts` to re-export everything:

**src/components/index.ts**
```typescript check
export * from './Position'
export * from './Velocity'
export * from './Health'
```

### `src/systems/` — System Implementations

Systems are the logic layer. They query entities and modify their components each frame.

**src/systems/Movement.ts**
```typescript check
import { Position, Velocity } from "../components";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

export const MovementSystem = defineSystem(() => {
  const query = useQuery([Position, Velocity]);

  onUpdate((dt) => {
    for (const chunk of query) {
      const pos = chunk.get(Position);
      const vel = chunk.get(Velocity);
      for (let row = 0; row < chunk.count; row += 1) {
        pos.x[row] = (pos.x[row] ?? 0) + (vel.x[row] ?? 0) * dt;
        pos.y[row] = (pos.y[row] ?? 0) + (vel.y[row] ?? 0) * dt;
      }
    }
  });
});
```

### `src/scenes/` — Scene Definitions

Scenes are functions that set up gameplay and register systems:

**src/scenes/GameScene.ts**
```typescript check
import { defineScene, useSystem } from '@gwenjs/core/scene'
import { MovementSystem } from '../systems/Movement'

export const GameScene = defineScene('game', () => {
  useSystem(MovementSystem())
})
```

### `src/actors/` — Named Entities

Actors are named, singleton-like entities defined with `defineActor()`. Use them for things that exist once per scene — the player, a boss, a camera. Each actor has its own lifecycle (`onStart`, `onDestroy`) and can use physics composables.

**src/actors/Player.ts**
```typescript check
import { defineActor, definePrefab, onStart } from "@gwenjs/core/actor";
import { useComponent } from "@gwenjs/core/system";
import { useBoxCollider, useDynamicBody } from "@gwenjs/physics2d";
import { Position, Health } from "../components";

const PlayerPrefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: Health, defaults: { hp: 100 } },
]);

export const PlayerActor = defineActor(PlayerPrefab, () => {
  const pos = useComponent(Position);
  useDynamicBody({ gravityScale: 1 });
  useBoxCollider({ w: 1, h: 2 });

  onStart(() => {
    pos.x = 100;
    pos.y = 100;
  });
});
```

### `src/prefabs/` — Reusable Entity Templates

Prefabs are defined with `definePrefab()` for entities you spawn in bulk — bullets, coins, enemies. They declare which components each instance gets and their default values. The `src/prefabs/` folder is a convention: nothing reads it, and a plain `import` of the prefab works from any folder.

**src/prefabs/Bullet.ts**
```typescript check
import { definePrefab } from '@gwenjs/core/actor'
import { Position, Velocity } from '../components'

export const BulletPrefab = definePrefab([
  { def: Position, defaults: { x: 0, y: 0 } },
  { def: Velocity, defaults: { x: 0, y: 10 } },
])
```

### `src/plugins/` — Local Plugins

Files in this directory are **auto-discovered and registered automatically** — no `gwen.config.ts` entry needed.

Each file must export a `definePlugin` factory as its **default export**:

**src/plugins/audio.ts**
```typescript check
import { definePlugin } from '@gwenjs/kit/plugin'

declare module '@gwenjs/schema' {
  interface GwenProvides {
    audio: { dispose(): void }
  }
}

function createAudioManager() {
  return { dispose() {} }
}

export default definePlugin({ provides: ['audio'] }, () => ({
  name: 'audio',
  setup(engine) {
    const manager = createAudioManager()
    engine.provide('audio', manager)
    engine.hooks.hook('engine:stop', () => manager.dispose())
  },
}))
```

::: info Export default, not named
The framework calls the factory with no arguments at registration time. If your plugin needs options, use a local module instead (see `src/modules/` below).
:::

::: tip Flat files only
`src/plugins/audio.ts` ✅ — `src/plugins/audio/index.ts` ❌. Subdirectories are not scanned. Plugins are intentionally single-file — if a plugin grows large enough to need multiple files, wrap it in a local module (`src/modules/`) instead.
:::

### `src/modules/` — Local Modules

Files in this directory are **auto-discovered**. They run at **build time**, and the plugins they declare install after `config.plugins` and before `src/plugins/`. They work exactly like npm modules declared in `gwen.config.ts`, but live in your project — no package to publish, no config entry required.

Each file must export a `defineGwenModule` definition as its **default export**.

**Name inference** — `defineGwenModule()` requires `meta.name`. A call without it throws `KIT:MODULE_INVALID`. A local file that exports a plain object still gets an inferred name when `meta.name` is missing or empty:

| File | Inferred name |
|---|---|
| `src/modules/score.ts` | `local:score` |
| `src/modules/score/index.ts` | `local:score` |
| explicit `meta: { name: 'my-score' }` | `my-score` |

**Options** — `defineGwenModule<Options>` declares the options, and `defaults` gives their values. A local module has no call in `gwen.config.ts`, so it runs with its `defaults`. For an npm module, the user passes them in the module call (see [Writing a Custom Module](/kit/custom-module#module-with-options)):

**src/modules/score.ts**
```typescript check
import { defineGwenModule } from '@gwenjs/kit/module'
import { definePlugin } from '@gwenjs/kit/plugin'

interface ScoreOptions {
  maxScore?: number
}

declare module '@gwenjs/schema' {
  interface GwenProvides {
    score: { get(): number; add(n: number): void; reset(): void }
  }
}

const scoreDefaults: ScoreOptions = { maxScore: 999 }

export const ScorePlugin = definePlugin(
  { provides: ['score'], options: { defaults: scoreDefaults } },
  (opts) => ({
    name: 'score',
    setup(engine) {
      let score = 0
      engine.provide('score', {
        get: () => score,
        add: (n: number) => { score = Math.min(score + n, opts.maxScore ?? 999) },
        reset: () => { score = 0 },
      })
    },
  }),
)

export default defineGwenModule<ScoreOptions>({
  meta: { name: 'local:score' },
  defaults: { maxScore: 999 },
  setup(options, gwen) {
    gwen.addPlugin({ src: "./src/modules/score", export: "ScorePlugin", options })
  },
})
```

::: tip Subdirectory support
`src/modules/score/index.ts` is supported. A plain export with no `meta.name` is inferred as `local:score`. Use this to split a complex module across multiple files.
:::

### `src/assets/` — Static Files

Keep sprites, sounds, level data, and other assets organized here. Vite will handle bundling and optimization.

```
assets/
├── sprites/
│   ├── player.png
│   ├── enemies/
│   └── ui/
├── sounds/
│   ├── jump.wav
│   └── music/
└── levels/
    ├── level1.json
    └── level2.json
```

### `src/utils/` — Shared Utilities

Common helpers that don't fit elsewhere: math functions, input helpers, state managers, etc.

**src/utils/math.ts**
```typescript check
export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

export function distance(x1: number, y1: number, x2: number, y2: number) {
  return Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2)
}
```

## Load Order

Plugins and modules are applied in this order:

1. Built-in framework plugins (viewports, screen)
2. `gwenConfig.plugins`
3. Plugins declared by modules at build time (npm modules, then `src/modules/`)
4. `src/plugins/`
5. Scene systems

npm modules declared in `gwen.config.ts → modules` and local modules in `src/modules/` run at **build time** inside `setupModules` (local modules after the npm modules, loaded through `jiti`; a custom directory comes from `localModulesDir`, `false` disables them) and register their plugins via `gwen.addPlugin()`. The browser bundle runs no module `setup`; it installs the resolved plugin list (config plugins, then the plugins declared by modules, then local plugins, then scene systems) one at a time and, if an install fails, stops the engine before showing the error.

## Scaling Patterns

As your game grows, consider these organizational patterns:

**By Feature** — Group related components, systems, and scenes together:

```
src/
├── features/
│   ├── player/
│   │   ├── components/
│   │   ├── systems/
│   │   └── prefabs/
│   ├── enemies/
│   │   ├── components/
│   │   ├── systems/
│   │   └── prefabs/
│   └── ui/
│       ├── systems/
│       └── scenes/
```

**By Responsibility** — Keep systems, components, and prefabs in their own top-level directories (shown above). This works well for smaller games.

**By Domain** — Separate gameplay, graphics, physics, audio, and networking into their own domains with plugins.

## Best Practices

1. **Use index files** — Re-export from `components/index.ts`, `systems/index.ts`, etc., for clean imports.
2. **One component per file** — Easier to find and refactor.
3. **Name systems after what they do** — `MovementSystem`, `CollisionSystem`, not `UpdateLogic`.
4. **Prefabs for complex entities** — If an entity uses 3+ components, create a prefab for it.
5. **Plugins for reusable features** — Input handling, UI, animations—wrap in plugins so other projects can reuse them.

## Next Steps

- **[Components](/essentials/components)** — Learn how to design component schemas.
- **[Systems](/essentials/systems)** — Master system queries and hooks.
- **[Scenes](/essentials/scenes)** — Compose and manage scenes.
- **[Prefabs](/essentials/prefabs)** — Create reusable entity templates.
