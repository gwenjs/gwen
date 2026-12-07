# ADR 0008 — Package layering

## Status

Accepted.

## Decision

architecture/map.json is the authority for dependency direction.
Each package has one edge rule. One relative-import rule covers every unit.
Both cite this record.
Layers, low to high: schema and math, then kit, then core, then renderer-core and physics-core, then physics2d and physics3d, then app.
vite may import app and the layers under app, except physics2d and physics3d.
physics2d and physics3d may import vite.
app does not import physics2d or physics3d, so the allow sets stay acyclic.
camera-core sits with renderer-core and may import it.
physics3d-fracture imports no unit.
plugin-conformance and docs-check are tooling and sit outside that chain.
kit may not import core.
A relative import stays inside its unit.
