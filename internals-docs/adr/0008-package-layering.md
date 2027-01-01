# ADR 0008 — Package layering

## Status

Accepted.

## Decision

architecture/map.json is the authority for dependency direction.
Each package has one edge rule. One relative-import rule covers every unit.
Both cite this record.
Layers, low to high: schema and math, then kit, then renderer-core and physics-core, then physics2d and physics3d, then app.
A genre kit, of role `kit`, sits above the plugins, and no plugin and no framework package imports one.
Genre kits live in their own repositories.
`@gwenjs/kit` is not a genre kit: its role is tooling.
vite may import app and the layers under app, except physics2d and physics3d.
physics2d and physics3d may import vite.
physics2d, physics3d and the other physics packages import no renderer, no camera and no rendering library.
app does not import physics2d or physics3d, so the allow sets stay acyclic.
camera-core sits with renderer-core and may import it.
physics3d-fracture imports no unit.
plugin-conformance and docs-check are tooling and sit outside that chain.
kit may not import core.
Core is not an importable layer.
Only `@gwenjs/app` and `@gwenjs/vite` import `@gwenjs/core` or list it under `dependencies` or `optionalDependencies`.
Every other package takes types from `@gwenjs/schema` and functions from its own `#gwen/<x>` entry.
A test may import only `@gwenjs/core/testing` and `@gwenjs/core/node` from core.
A cross-package test lives in the unit allowed to import every package it tests.
A fixture names only the unit that reads it.
plugin-conformance holds the conformance tests of the framework packages, so it may import physics-core, physics2d and physics3d.
integration also imports app, kit, math, vite and physics3d-fracture: its tests and fixtures run the pairs they name.
plugin-conformance also imports vite: a tool that judges a package reads the rule of the tool that compiles it, two copies would drift.
docs-check imports vite, because its tests run the documented transform examples on the plugin; plugin-conformance imports docs-check, because its docs test reads the fences.
The `core-dependency` rule in architecture/map.json enforces this, with no baseline entry.
A relative import stays inside its unit.
