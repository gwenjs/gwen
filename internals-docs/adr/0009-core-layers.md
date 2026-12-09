# ADR 0009 — Core layers

## Status

Accepted.

## Decision

architecture/map.json holds one `layers` rule for `@gwenjs/core`. It orders the files of `packages/core/src` in layers, lowest first.
A production file imports, by relative path, only a file of its own layer or a lower one. Type and value imports count alike.
Test files and files outside `src` are not checked.
Each prefix is a folder or a single file. The longest prefix decides. Each production file of `src` is in one layer.
Layers, low to high: kernel, bridge, engine, system, actor, scene, router, tween, dev, entries.
kernel holds the shared base and a few single files of `engine/`. `errors.generated.ts` is in kernel.
`engine/engine-types.ts` stays in engine: the kernel files that import it stay recorded.
Today's upward imports are recorded in architecture/baseline.json under ticket #823.
