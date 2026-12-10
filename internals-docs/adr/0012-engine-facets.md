# ADR 0012 — Engine facets

## Status

Accepted.

## Decision

`GwenEngine` is the sum of ten facets declared in `packages/core/src/engine/types/engine.ts`: `GwenEngine<Group>Facet` for Instance, Plugins, Hooks, Context, Lifecycle, WasmModules, Ecs, Config, Disposables and Stats.
`GwenEngine` declares no member of its own. It extends the facets and the base `GwenPluginEngine`, minus the members a facet narrows (`hooks`, `memory`, `disposables`).
The members move unchanged: `keyof GwenEngine` is the same list as before the split.
architecture/map.json holds one `forbidden-name` rule, `forbidden-name:GwenEngine`, for `@gwenjs/core`.
It counts the production files of `packages/core/src` that name `GwenEngine` as an exact word of code. A comment, a string, `GwenEngineOptions`, `GwenEngineBase` and a test file do not count. A file counts once.
Each such file is recorded in architecture/baseline.json under ticket #872. The count may only fall: a new file naming `GwenEngine` fails, and a record whose file no longer names it fails as stale.
A file takes the facet it uses, not the whole engine.
