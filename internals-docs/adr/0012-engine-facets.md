# ADR 0012 — Engine facets

## Status

Accepted.

## Decision

`GwenEngine` is the sum of ten facets declared in `packages/core/src/engine/types/engine.ts`: `GwenEngine<Group>Facet` for Instance, Plugins, Hooks, Context, Lifecycle, WasmModules, Ecs, Config, Disposables and Stats.
`GwenEngine` declares no member of its own. It extends the facets and the base `GwenPluginEngine`, minus the members a facet narrows (`hooks`, `memory`, `disposables`).
The members move unchanged: `keyof GwenEngine` is the same list as before the split.
The engine gains one member, `time`, with #1248 (TIME-1). It is the engine time of ADR 0013. Until that change lands, the list does not hold it.
The test `packages/core/tests/types/engine-facets.test-d.ts` freezes the member list. The line for `time` is added there by the change of #1248 (TIME-1).
architecture/map.json holds one `forbidden-name` rule, `forbidden-name:GwenEngine`, for `@gwenjs/core`.
It counts the production files of `packages/core/src` that name `GwenEngine` as an exact word of code. A comment, a string, `GwenEngineOptions`, `GwenEngineBase` and a test file do not count. A file counts once.
No file is recorded in architecture/baseline.json: the rule has no baseline row. A new file naming `GwenEngine` fails.
A file takes the facet it uses, not the whole engine. For `provide`, `inject`, `tryInject`, `createLiveQuery` and `phase`, which no facet holds, it takes a `Pick<GwenPluginEngine, ...>`.

## Category kept by the rule

The rule keeps one category of hits. It is defined by what the file is, never by a list of files:
- The declaring module: the file that declares `GwenEngine` with `interface`, `type` or `class`. It is no fault. An import, a re-export or an alias of the name in another file is a fault.
- A file of the `entries` layer of the `layers` rule of the unit, re-export included. These files hand the engine type to the game.
- The signature of an exported declaration listed in the `expose` field of the rule: `createEngine`, `setupGwen`, `useEngine`, `setActiveEngine`, `createRealEngine`, `RealEngineHandle` and `asFullEngine`. A function runs from `export` to the `{` of its body, braces of its parameter types nested. An interface or a type alias is the whole declaration. A const arrow function, a class and a declaration that is not exported are not kept. The `import` that brings the name into such a file is kept too. Every other hit of the file is a fault, found by scanning all of them: a body that names the engine is a fault.

The field `public` of the rule names `packages/core/public-api.snap.json`. `architecture/map.json` is faulty when `expose` is set and that snapshot is missing, is not JSON, or does not list one exposed name under the `values` or `types` of any subpath. `public` without `expose`, and `expose` without `public`, are faults too.
Adding or changing `public` or `expose` loosens the map: the guard asks for the `arch-map-approved` label.
