# GWEN

[![CI](https://github.com/gwenjs/gwen/actions/workflows/ci.yml/badge.svg)](https://github.com/gwenjs/gwen/actions/workflows/ci.yml)
[![License: MPL-2.0](https://img.shields.io/badge/license-MPL--2.0-blue.svg)](https://opensource.org/licenses/MPL-2.0)
[![docs](https://img.shields.io/badge/docs-gwenjs.github.io%2Fgwen-informational)](https://gwenjs.github.io/gwen/)
[![pnpm](https://img.shields.io/badge/package%20manager-pnpm-orange)](https://pnpm.io)

A composable TypeScript-first web game engine with a Rust/WebAssembly core.

Write game logic in TypeScript. Run ECS, physics, and math in pre-compiled WebAssembly. No Rust required.

---

## Why GWEN?

Raw WebGL is too low-level. Full game engines are too opinionated. Rendering libraries have no ECS or scene management.

GWEN is the missing layer: a composable, TypeScript-native foundation for web games that doesn't dictate your renderer or physics backend.

The first 3D renderer strategy is an optional three.js adapter (`@gwenjs/renderer-three`). It is not a dependency of core. The decision is in `internals-docs/renderer-system.md`; the package location is in `CONTRIBUTING.md` (section "Where official plugins live"). The adapter itself is a follow-up.

- **TypeScript DX** — define components, systems, actors, and scenes with full type inference
- **WASM performance** — ECS engine and physics run in Rust/WASM, not in JS
- **Composable by design** — plugins and modules extend the engine without touching core
- **Zero Rust setup** — WASM ships pre-compiled in npm packages

---

## Packages

| Package | Description |
|---|---|
| `@gwenjs/core` | ECS engine, components, systems, actors, scenes, scene router |
| `@gwenjs/app` | Engine bootstrap and `defineConfig()` |
| `@gwenjs/kit` | Plugin and module authoring API |
| `@gwenjs/math` | Vectors, quaternions, colors, springs, scalar helpers |
| `@gwenjs/physics2d` | 2D rigid-body physics (Rapier via WASM) |
| `@gwenjs/physics3d` | 3D rigid-body physics (Rapier via WASM) |
| `@gwenjs/physics3d-fracture` | Destructible mesh support for physics3d |
| `@gwenjs/schema` | Component schema primitives and type utilities |
| `@gwenjs/vite` | Vite plugin — system name injection |

---

## Quick Start

```sh
pnpm create @gwenjs/create my-game
cd my-game
pnpm install:all
pnpm dev
```

No Rust toolchain needed — WASM ships pre-compiled.

---

## How It Works

```
┌─ Your Game Code (TypeScript) ─────────────────────┐
│  components, systems, actors, scenes, plugins      │
└────────────────────────┬───────────────────────────┘
                         │ imports @gwenjs/*
         ┌───────────────┴──────────────┐
         │  @gwenjs/core                │
         │  @gwenjs/physics2d / 3d      │
         │  @gwenjs/math                │
         └───────────────┬──────────────┘
                         │ WASM bridge
┌────────────────────────┴───────────────────────────┐
│  gwen_core.wasm (Rust)                             │
│  — ECS engine      — Linear memory (SoA layout)   │
│  — Rapier physics  — Math primitives               │
└────────────────────────────────────────────────────┘
```

Component data lives in WASM linear memory, one chunk at a time. A system reads a field with `chunk.get(Def)` inside a chunk loop.

---

## Example

```ts check
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { defineScene, useSystem } from "@gwenjs/core/scene";

const Position = defineComponent({
  name: "ReadmePos",
  schema: { x: Types.f32, y: Types.f32 },
});
const Velocity = defineComponent({
  name: "ReadmeVel",
  schema: { x: Types.f32, y: Types.f32 },
});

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

export const GameScene = defineScene("game", () => {
  useSystem(MovementSystem());
});
```

---

## Development

### Prerequisites

- Node.js 18+, pnpm 8+
- Rust 1.99.0, wasm-pack 0.13.1, and wasm-opt 133 (only needed to rebuild WASM — not required for TypeScript-only changes). `./scripts/build-wasm.sh` runs `wasm-opt -Oz` on every browser binary. `GWEN_SKIP_WASM_OPT=1` skips that on a laptop and is refused when `CI=true`.

### Setup

```sh
pnpm install
```

To also build WASM from source:

```sh
pnpm install:all   # installs deps + builds WASM
```

### Commands

```sh
pnpm dev           # start all packages in watch mode
pnpm build         # build WASM + all TS packages
pnpm test          # run Rust + TypeScript tests
pnpm test:ts       # TypeScript tests only
pnpm typecheck     # type-check all packages
pnpm lint          # oxlint
pnpm lint:fix      # auto-fix lint issues
pnpm format        # oxfmt
pnpm docs:dev      # start documentation site
```

### Repository Structure

```
packages/
├── core/            # @gwenjs/core
├── app/             # @gwenjs/app
├── kit/             # @gwenjs/kit
├── math/            # @gwenjs/math
├── schema/          # @gwenjs/schema
├── physics2d/       # @gwenjs/physics2d
├── physics3d/       # @gwenjs/physics3d
├── physics3d-fracture/
└── vite/            # @gwenjs/vite
crate/               # Rust source (ECS + physics WASM)
docs/                # VitePress documentation site
```

---

## Documentation

Full documentation at [gwenjs.github.io/gwen](https://gwenjs.github.io/gwen/) — or run it locally:

```sh
pnpm docs:dev
```

---

## License

[MPL-2.0](./LICENSE)
