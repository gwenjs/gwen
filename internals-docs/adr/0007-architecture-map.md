# ADR 0007 — Architecture map

## Status

Accepted.

## Decision

architecture/map.json is the authority for the package and crate list.
`internals-docs/structure.md` is the render of that map.
A role is one of core, plugin, bridge, contract, schema, tooling or kit.
Change the map, then run `node scripts/arch-map.mjs --write`.
