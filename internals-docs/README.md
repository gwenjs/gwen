# GWEN Engine Internal Documentation

This directory contains documentation for contributors working on the GWEN engine itself — not for end users.

## Quick Links

- **[Architecture Overview](./architecture.md)** — Two-layer design, package structure, key decisions
- **[Architecture map](./adr/0007-architecture-map.md)** — `architecture/map.json` is the authority for the package and crate list
- **[Package layering](./adr/0008-package-layering.md)** — dependency direction between packages
- **[ADR-0001 — Component storage](./adr/0001-component-storage.md)** — chosen layout, rejected options, measured numbers
- **[Threading model](./adr/0002-threading-model.md)** — ADR 0002, main thread for v1.0
- **[WASM build profile](./adr/0003-wasm-build-profile.md)** — ADR 0003, profile matrix of #93: measured tables, recommendation, choices left to the maintainer
- **[WASM size baselines](./adr/0006-wasm-size-baselines-rapier-0-36.md)** — ADR 0006, size cost of Rapier 0.36.1 accepted
- **[Separate crates trial](./adr/0011-separate-crates-trial.md)** — ADR 0011, 3D physics in its own crate: measured numbers, costs, recommendation no-go
- **[Scene runtime rules](./adr/0013-scene-runtime.md)** — ADR 0013, four owners, gates, scope states, ownership, flags, dependency direction
- **[Contract entries](./adr/0014-contract-entries.md)** — ADR 0014, all or nothing, layers, providers, types from the contract
- **[Contributing Guide](./contributing.md)** — Setup, build commands, commit conventions, release process
- **[WASM & Crate Builds](./crate-builds.md)** — Rust/WASM variants, build process, output locations

## Quick Start

```bash
# Clone and install
git clone https://github.com/gwenjs/gwen
cd gwen
pnpm install

# Build TypeScript packages
pnpm build:ts

# Build WASM (requires Rust + wasm-pack)
pnpm build:wasm

# Run tests
pnpm test

# Run linter
pnpm lint

# TypeScript type checking
pnpm typecheck
```

## Next Steps

1. Read [Architecture Overview](./architecture.md) to understand the system design
2. Follow [Contributing Guide](./contributing.md) for detailed setup and workflows
3. Check [WASM & Crate Builds](./crate-builds.md) if working with Rust code
