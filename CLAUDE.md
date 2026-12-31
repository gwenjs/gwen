# CLAUDE.md

GWEN is a TypeScript-first **web game framework** (Nuxt-like) built on a Rust/WASM ECS core.
The framework hides infrastructure complexity behind a composable API, generates boilerplate
at build time, and ships pre-compiled WASM — users never touch Rust.

> Full API reference → `docs/essentials/` · `docs/api/` · `docs/advanced/` · `docs/kit/`

---

## Absolute rules

1. `pnpm format` — fix and retry if it fails
2. `pnpm lint` — fix and retry if it fails
3. `pnpm typecheck` — fix and retry if it fails
4. `pnpm test` — fix and retry if it fails

Never declare a task done before all 4 pass.

5. Never commit `docs/superpowers/` — specs and plans are local-only (gitignored).

6. A boundary defect fix is accepted only with a real-WASM test that fails without the fix. Boundary means a `#[wasm_bindgen]` export, a `WasmBridgeImpl` method, a view over linear memory, or a plugin↔core WASM call. The test lives under `tests/integration-wasm/` of the package that owns the behaviour.

7. Four oxlint rules gate `packages/*/src`: no `as X` (except `as const`), no `!` non-null assertion, no `any`, no ts-ignore directive, and no ts-expect-error directive without a description. Tests, benches, vitest configs and `packages/*/src/entity-id.negative.ts` are out of the gate by glob. A cast stays only for (i) a value that still holds an `unknown` from WASM, a worker, AST data or a named third-party type, (ii) a repo generic, heterogeneous-storage or deferred-conditional-type case that TypeScript cannot express without a public type change (for example per-engine tables that store actors of different `Props`, a rest tuple chosen by a conditional type on `Props`, a correlated union keyed by a string, or `WritableHookMap<T>` built from a generic `T`), or (iii) a value that is built empty or pre-sized and filled afterwards (a Proxy target, a pre-sized buffer), or a removal that the caller has proven, when TypeScript cannot express the proof: the empty Proxy target of core `use-component.ts`, the pre-sized tick buffer of core `tween-pool.ts`, and the `undefined` removal of core `engine-entities.ts`. The file is listed in `scripts/oxlint/cast-exemptions.json`, the override that turns off only `typescript/consistent-type-assertions`, and every such cast carries `// boundary: <reason>` on the same line as the cast. A file leaves the list when it holds no cast, and the list is explicit files, never a glob. Anything else is type erasure inside the repo: type it. `uncheckedAt` (an indexed read proven by a loop bound) is defined once, in `@gwenjs/kit`, and every package imports it from there. The package-local `src/internal/unchecked.ts` (core and physics3d; the entry does not export it) holds the other marked casts that are proven by the caller: `popUnchecked`, `getUnchecked`, a WASM export table (`liveWasmBridge`), and `ownedPluginName` (a runtime plugin name branded as `GwenPluginName` for the actor pool). A plugin `setup()` that needs the full engine calls `asFullEngine(engine)` from `@gwenjs/core`: one marked cast in core instead of one per plugin. The two `any` of `packages/core/src/hooks/index.ts` have their own override, because the hookable type accepts only an `any`-valued index signature for interface hook maps.

---

## Repository structure

The package and crate list is `architecture/map.json`.

Math stays `allocation-free on the `*Mut` path`.

## Placement

Name the owning unit before the first edit. The owning unit is the first output line of `node scripts/arch-explain.mjs [--root <dir>] <path>`. The unit list is `architecture/map.json`. Its rendered page is `internals-docs/structure.md`.

When a change is one of the four below, stop before the edit, ask the maintainer, say what is needed and why.

A stop is lifted for what the ticket's spec already states.

- `new-edge`: an import of a unit absent from the allow list the explain command prints for the importing path, or a relative import that leaves the unit.
- `new-unit`: a new package or crate.
- `new-public-entry`: a new key in a package `exports` map.
- `growing-oversized-file`: adding lines to a file above 500 code lines, tests excluded.

Every `## Technical spec` holds the owning unit and the expected blast radius.

Never split a file only to pass a size check. Never create a catch-all module.

- The spec holds a placement statement.
- The `Blast radius` section of the pull request matches the spec.
- Each undeclared-unit warning of the contract run is read against the spec.
- No stop condition was crossed without the maintainer's answer.
- No file was split only to pass a size check, and no catch-all module was created.

## Dev commands

```sh
pnpm dev                  # watch mode (TS + Rust)
pnpm test:ts              # TS tests only
pnpm test:wasm            # real WASM integration tests
pnpm test:cargo           # Rust tests only
pnpm lint:fix             # auto-fix lint
pnpm lint:rust            # cargo fmt, the clippy deny set, and check:unsafe
pnpm build:wasm           # rebuild WASM

# Single test file
pnpm --filter @gwenjs/core exec vitest run src/path/to/file.test.ts
```

---

## Architecture

```
Game code (TypeScript)
  └─ @gwenjs/core    Components, Systems, Actors, Scenes, Zones
  └─ @gwenjs/kit     Plugin + Module authoring
  └─ @gwenjs/app     defineConfig() — build-time framework config
  └─ @gwenjs/vite    Vite plugin: code transforms, virtual modules
       ↕ WASM bridge (typed-array views over WebAssembly.Memory)
gwen_core.wasm       SoA linear memory, ECS kernel, Rapier physics
```

---

## Design philosophy

### Framework pattern (Nuxt-like)

GWEN manages `index.html`, `main.ts`, and the Vite config. Users only write `gwen.config.ts`
at the root. The framework reads it at build time to:
- Register modules and plugins
- Configure the WASM variant (`light | physics2d | physics3d`)
- Generate type augmentations and virtual modules
- Extend the Vite config

**No `vite.config.ts`, no `main.ts`** — these are framework responsibilities. Extend Vite via
the `vite` or `hooks` fields in `gwen.config.ts`.

### Composable context system

Every GWEN API is a **composable** — a function that works only when an engine context is
active. The context is active inside:
- `defineSystem(() => { ... })` — system factory
- `defineActor(prefab, () => { ... })` — actor factory
- `defineScene(name, () => { ... })` — scene factory
- `definePlugin({ setup(engine) { ... } })` — plugin setup
- `engine.run(() => { ... })` — explicit context block

Outside these boundaries, composables throw `GwenContextError` from `@gwenjs/core` (re-export) or `@gwenjs/kit`. The message is `[where] what`, then `Fix:` when a dev hint is set, then `See <docsUrl> (<code>)`. `where` is the composable, or `GWEN`. Branch on `e.code`. The Vite plugin propagates
context across `await` boundaries automatically for `onEnter`/`onExit`/`onPreload`. For other async
contexts, the **capture pattern** is required:

```ts
// ✅ Capture handle synchronously in factory, use as closure after await
const transform = useTransform()
onStart(async () => {
  await loadAssets()
  transform.setPosition(400, 300)  // closure — context not needed
})
```

### Composable surface

In kit, physics2d, physics3d, camera-core and renderer-core, every function export of a package
entry starts with `define`, `use`, `on`, `place`, `create`, `get` or `with` followed by a capital
letter. A function export that is a pure helper and not a composable keeps its name and is listed,
with its reason, in the `allow` record of its package test. The `@gwenjs/core` entries carry their
own allowlist in `packages/core/tests/composable-surface.test.ts`. Every `use*` and `on*` export
throws `GwenContextError` when called outside a context: it neither returns `null` nor does
nothing.

`runComposableSurfaceSuite(entry, { allow })` from `@gwenjs/plugin-conformance` registers both
rules as vitest rows. A package calls it from `tests/composable-surface.test.ts`. A name in
`allow` that is not a function export fails the prefix row.

A guide never tells the reader to read or assign a field that starts with an underscore. The test
`packages/docs-check/tests/docs-underscore.test.ts` scans every ts fence of `docs/`, `CLAUDE.md`
and the package READMEs, and fails on `receiver._field` (`this._field` is not flagged). Use
the public API in the fence.

### ECS — chunk columns

Components live in the WASM chunk store. Record: [ADR-0001](internals-docs/adr/0001-component-storage.md).

A chunk is one archetype. Every component in that chunk shares the row index. Row order is
not stable, so a field is never indexed by entity id. `chunk.get(Def)` returns live typed
arrays for numeric fields other than `i64` and `u64`. Strings are absent from those columns.
`engine.getComponent` returns a snapshot. After WASM memory grows, call `chunk.get` again.
Field views are tracked in #74.

```ts
const query = useQuery([Position, Velocity])
onUpdate((dt) => {
  for (const chunk of query) {
    const pos = chunk.get(Position)
    const vel = chunk.get(Velocity)
    for (let i = 0; i < chunk.count; i++) pos.x[i] += vel.x[i] * dt
  }
})
```

`Position.x[entityId]` and `chunk.x[i]` are not APIs. `ComponentDefinition` has no field arrays.
Identity comes from `chunk.entityId(row)`.

Adding or removing a component moves the row to another chunk. A cold add writes defaults,
then the given keys. An in-place add patches only those keys. Inside an open chunk loop,
add, remove, and destroy wait until the loop closes. `query.each()`
is the per-entity path. During an update phase it logs `CORE:QUERY_PER_ENTITY_PATH`.
`useComponent` is the other per-entity call. Either form logs the same code when it is called during an update phase. Deprecated: `createLiveQuery` logs it too when its result is iterated from a system or from a plugin's own update hook.

```ts run
import assert from "node:assert/strict";
import { defineComponent, Types } from "@gwenjs/core";
import { useQuery } from "@gwenjs/core/system";

const Position = defineComponent({
  name: "DocsStorageClaudePos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const id = engine.createEntity();
engine.addComponent(id, Position, { x: 1, y: 0 });
const query = engine.run(() => useQuery([Position]));
for (const chunk of query) {
  const pos = chunk.get(Position);
  pos.x[0] = 7;
}
assert.equal(engine.getComponent(id, Position)?.x, 7);
```

Systems query matching entities (`useQuery`). Actors own one entity. A prefab is a component
template; an actor wraps a prefab with lifecycle hooks and a public API. Entity IDs are `bigint`.

### Build-time transforms (@gwenjs/vite)

The Vite plugin performs source-level transforms that would be impossible at runtime:
- Injects readable system/actor names from exported variable names (devtools, debugging)
- Auto-discovers `src/actors/` and `src/scenes/` and wires them into virtual modules
- Propagates engine context across `await` in `onEnter` / `onExit` / `onPreload` callbacks

Virtual modules (`virtual:gwen/actors`, `virtual:gwen/scenes`, …) are consumed internally
by the framework bootstrap — users rarely import them directly.

---

## Key patterns

### Actor vs System

| | Actor | System |
|---|---|---|
| Entity ownership | One entity per instance | Queries many entities |
| Lifecycle | `onStart` / `onUpdate` / `onDestroy` per instance | `onUpdate` shared across all matching entities |
| Use case | Named game objects (player, boss, HUD) | Bulk logic (movement, physics, AI sweep) |
| State | Local to instance | Global / shared |

Use actors for **unique, named objects**. Use systems for **batch operations**.

### Lifecycle phases (execution order per frame)

`onBeforeUpdate` → `onUpdate` → `onAfterUpdate` → `onRender`

All four phases are valid in both systems and actors. `onStart` / `onDestroy` are
actor-only and never exist on systems. `onEvent` does not exist.

### Dependency injection in systems

Systems receive external dependencies as factory arguments, keeping them decoupled:

```ts
// System accepts any object that satisfies the interface
export const CombatSystem = defineSystem((target: { takeDamage(n: number): void }) => { ... })

// Scene wires the concrete actor at setup time
useSystem(CombatSystem(player))
```

### Event system (`useHook`)

| | `useHook(event, fn)` |
|---|---|
| Valid in | any context (system, actor, plugin) |
| Auto-cleanup | when context ends |
| Pool dormancy | warns in dev if actor is dormant |
| Import | `@gwenjs/core` |

`onEvent` does not exist. Use `useHook()`.

Custom hooks must be declared with `defineHooks()` and merged into `GwenRuntimeHooks` via
`declare module "@gwenjs/schema"` and declaration merging (`InferHooks<T>`) for full type safety project-wide.
Hook names must follow `'namespace:action'` convention — `engine:*` and `entity:*` are
reserved for internal hooks.

### Plugin → service → consumer chain

A plugin lists its service keys in `provides` and registers each with `engine.provide('name', impl)` in its `setup()`.
Any system or actor can retrieve it with `useService('name')` from `@gwenjs/core/system`.
This is the canonical way to share runtime state between unrelated parts of the game.

### Actor pool (high-frequency actors)

For bullets, particles, and other high-frequency spawns, `defineActorPool` keeps a fixed set
of entities alive and marks them dormant instead of destroying them. After warm-up, reuse keeps that entity. It still allocates.
`defineActorPool` returns a definition (`plugin`, `actorName`) with no `acquire`. The pool handle
is obtained via `useActorPool(def)` in any engine context and passed explicitly to the systems
that need it. Inside a scene it also installs the pool and destroys it on scene exit, unless the pool is defined with `scope: "global"` or a custom scope.

### Module system (framework extensions)

`defineGwenModule` is the build-time equivalent of `definePlugin`. Modules run in Node.js
(not the browser) and extend the framework itself: adding plugins,
registering auto-imports, and extending the Vite config. `gwen.config.ts → modules` takes the
modules as values, imported from `<package>/module`.

---

## File conventions

```
gwen.config.ts         Required — framework entry point
src/
  components/          One component per file; re-export from index.ts
  systems/             One system per file; name the export (Vite injects it as display name)
  scenes/              Auto-discovered: each file exports a defineScene()
  actors/              Auto-discovered: each file exports a defineActor()
  prefabs/             Entity templates used by actors and systems
  plugins/             Optional custom plugins
  hooks.ts             Custom hook contracts + GwenRuntimeHooks augmentation
```

---

## Subpath imports

| What | From |
|---|---|
| `createEngine` `useEngine` `defineComponent` `Types` `createLogger` `setupGwen` `useHook` `onCleanup` `emit` `defineHooks` | `@gwenjs/core` |
| `defineSystem` `onUpdate` `onBeforeUpdate` `onAfterUpdate` `onRender` `useQuery` `useService` `useWasmModule` `useComponent` | `@gwenjs/core/system` |
| `defineActor` `onStart` `onDestroy` `definePrefab` `useActor` `useEntityId` `usePrefab` `useTransform` `defineLayout` `useLayout` `placeActor` `placeGroup` `placePrefab` `defineActorPool` `useActorPool` | `@gwenjs/core/actor` |
| `defineScene` `useScenes` `useOwnerScene` `useSystem` `onEnter` `onExit` `onPreload` `onTransitionExit` `onTransitionEnter` `deny` `redirect` | `@gwenjs/core/scene` |
| `defineZone` `useZones` | `@gwenjs/core/zone` |
| `startScenes` (generated entry only, no semver guarantee) | `@gwenjs/core/bootstrap` |
| `createEngine` `setupGwen` `loadGwenModule` (Node) | `@gwenjs/core/node` |
| `definePlugin` | `@gwenjs/kit/plugin` |
| `defineGwenModule` | `@gwenjs/kit/module` |
| `defineConfig` | `@gwenjs/app` |
| `useDynamicBody` `useStaticBody` `useKinematicBody` `useBoxCollider` `useSphereCollider` … | `@gwenjs/physics2d` |
| `usePhysics3D` … | `@gwenjs/physics3d` |

---

## PR contract

One PR per ticket, against `v1-alpha`. The ticket's `## Technical spec` is the contract: names, codes and paths in it are exact. These rules are checked by CI (`agent-hygiene`) and by review.

1. A test must fail without the fix. Run the new tests against the base source before pushing. A test that passes with the fix deleted proves nothing.
2. The PR body has a table "Acceptance line -> test file::test name" for every Acceptance line, and a "Breaking changes" section (`None.` if none). A line with no test keeps the PR a draft. Never write "MISSING" or "not done" in a ready PR.
3. No new double cast (`as unknown` followed by `as`), no explicit any type, no @-prefixed ts-ignore or ts-expect-error directive, no comment that disables the linter, and no unwrap, expect, panic!, or assert! on an added Rust line. No vitest mock() or fn() helper. Under any `tests/integration-wasm` path, also no spyOn. Exceptions live in `scripts/agent-hygiene/allowlist.json` and need maintainer approval. A production line that the move proof accepts as a relocation is not a new line.
4. A breaking change (removed or renamed export, changed signature or type, changed runtime behaviour) needs `!` in the title, a `BREAKING CHANGE:` footer and the PR-body section, all listing the same items.
5. Docs, JSDoc and comments that a change makes false are fixed in the same PR, EN and translated twin. Grep for every symbol or behaviour you change.
6. Stay in scope: no unrelated refactor, no behaviour change hidden in a typing, test or docs commit. Hotspots (`gwen-engine.ts`, `vite/src/index.ts`, `bindings.rs`, `.github/workflows/*.yml`, package `exports`) only for what the spec says.
7. `Closes #N` only if the PR alone finishes the ticket. Otherwise `Part of #N`.
8. Commits are conventional, with no `Co-authored-by` and no AI attribution trailer.
9. Quality gate before every push: `pnpm format`, `pnpm lint`, `pnpm typecheck`, `pnpm test`. Then check the PR's own CI, and that CI checks the artifact that is published.

Write the failing test first. Assert the observable effect, not a mock call. Cover two instances and teardown. `Closes #N` only when every acceptance line is met and CI ran on that head.

The body has a `Blast radius` heading. Each list item starts with one `Unit.id`; the rest of the line is free text. A pull request that touches no unit writes `None.`

`scripts/check-pr-contract.mjs` strips fenced code (a fence indented by at most three spaces; four spaces is text; a backtick fence with a backtick in its info string, such as ```` ```note``` ````, is inline code and opens no fence) before the red-proof, review-word, and closing checks. The body has a Red proof table with one row per changed test file. A changed test file is a `*.test.*` / `*.spec.*` / Playwright `*.pw.*` file, a Cargo integration test `crates/<crate>/tests/<name>.rs`, a `*_test.rs` file, an allocation gate `bench/alloc/<name>.gate.ts`, or any `.rs` file whose diff adds a `#[test]` (or `#[tokio::test]`, `#[wasm_bindgen_test]`, `#[rstest]`, `#[test_case(…)]`) function, also on a one-line `mod tests { #[test] … }`: a Rust-only fix with inline tests needs its Red proof row. The exact line `Red proof: n/a (no code change)`, and a Red proof table whose every cell is `n/a`, are accepted only when the diff lists at least one path and every path is under `docs/`, ends with `.md`, or is under `.github/`. Code is never docs: `.github/workflows/**`, `.github/actions/**`, script files anywhere, `.github/scripts/*.mjs` included (`.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, `.cts`, `.tsx`, `.jsx`, `.vue`, `.sh`), and any `package.json` (`docs/package.json` included) need a changed test file. A repo-root `wasm-size.json` diff (alone or with docs paths) needs no changed test file when the body has a non-empty `## WASM size budget` section and only finite non-negative values under `variants.<name>` change. That diff's Acceptance table must cite `node scripts/check-wasm-size.mjs`, and the Red proof check is skipped. A baseline shrink, or a pure move of production lines, may omit the changed test file. The shrink is red on the merge-base tree and green on the head, the other edits are the removal, the Acceptance table cites `node scripts/arch-check.mjs`, and the Red proof table has one row per removed file and rule; a pure move needs a passing move proof, moved lines above zero, an unchanged baseline and a clean head run. Format characters (`\p{Cf}`: zero-width space, soft hyphen) are removed first. After markdown and punctuation are removed, any line or heading with the word `approve`, `approved`, `self-review`, `self review`, `reviewed-by`, or `reviewed by` is rejected, and so is the word `verdict` in a heading, at the start of a line outside a table, or before a colon. Before `is`, a dash or an em dash it is rejected only when a conclusion follows (`ship it`, `LGTM`, `approve…`, `accept…`, `reject…`, `merge…`, `ready`, `good`, `ok`, `sound`, `solid`, `block…`, `request…`, `needs work`, `go`, `no-go`, `green`, or a bare `pass` / `fail`). Each table cell is read as its own line: a cell that starts or ends with the word is a label, rejected only when its value (the rest of the cell or the next non-empty cell) is such a conclusion (`| Verdict | LGTM |`, `| Reviewer verdict | Ship it |`); `| verdict | string |` passes. Inline code spans are cut out first, so `` `verdict === "pass"` ``, `` `verdict: "pass"` `` and a mid-sentence verdict field pass: the review outcome belongs to the maintainer, outside the body. A closing keyword (`close`, `closes`, `closed`, `fix`, `fixes`, `fixed`, `resolve`, `resolves`, `resolved`), including `owner/repo#N` and a GitHub issue or pull URL, is rejected when a cell of an Acceptance table says `no test`, `no tests`, `no-test`, `notest`, `NO_TEST`, `no automated test`, `not tested`, `not unit-tested`, `not automatically tested`, `untested`, or `no coverage` (any case). The sentence "reviewed by the maintainer, who will approve or not" is not a verdict. A matched test file is a moved test file whose entry in the move proof has moved lines and no failure: it needs no Red proof row and is not counted as a changed test file; the table still holds at least one row. A test file with a changed line, a new test file, or a rename with no hunk is not matched and keeps its row.

`scripts/verify-red.sh` runs in the CI job `verify-red`, after the `rust` job, with the WASM and build-tools artifacts that job uploads. It copies each changed test file onto a worktree of the pull-request base, runs `pnpm install --frozen-lockfile` there. A default-config run does not build. The Vitest configs alias `@gwenjs/*` to sources. A file that the package default config excludes, but a dedicated `vitest.<name>.config.*` selects, runs with that config. `packages/vite/tests/bundle-size.test.ts` uses `vitest.bundle.config.ts`. The default config wins when it also selects the file. The base is built with `pnpm build:ts` before each dedicated-config run. A dedicated config may not alias every `@gwenjs/*` package. The base `packages/*/dist` is removed after that run. A later group does not see it. A missing `dist` never counts as a red test. Two dedicated configs that select the file, a config Vitest cannot load, a missing package directory or file, or a failed build, exit 2. A package with no config of its own whose script passes `--config X`, such as an `examples/*` `example:test`, runs with X merged with those aliases, from its own directory. The script copies the untracked `packages/*/wasm` and `packages/*/build-tools` directories of the checkout into the worktree, and compares results by test name (`node --test --test-reporter=tap`, Vitest JSON, or `cargo test -p <crate> --test <stem>` for a Cargo integration test `crates/<crate>/tests/<stem>.rs`; a test file that does not compile on the base because it uses an API the PR adds is a load error, handled as below). A Vitest `.mjs`/`.js` file is one that imports `vitest` at the top level. A test name is its describe path plus its title. A name that is not in the base copy of that file must fail; a new literal name the runner does not report (for example behind an `if`) makes the file not red. A name that already exists on the base may pass, with a warning. A dynamic title (template with `${}`, `it.each` / `test.for` placeholder such as `%s`, `$name` or `$0`, variable) is matched as a pattern; it may pass only when the base copy of the file has the same title, otherwise it follows the rule of a new name. A runner name that matches no source test name (a renamed or aliased runner such as `import { test as check }` or `const t = test`, `test.extend`, or a helper in another file) blocks when it passes and prints a warning when it fails. When such a name passes, the script also runs the base copy of the file on the base: a name that passes there too is an old test (for example one a helper registers) and only warns. Only a TAP line with children is a suite: `check('A')` next to `describe('A', …)` is a test. The passing pre-existing name is the limit of the check. A changed file with no new name prints `KEEP-ONLY`, not `RED`. When the file does not load on the base, the script first copies the test-support files the PR adds onto the base (added files under a `tests/`, `test/`, `__tests__/`, `fixtures/`, `__fixtures__/`, `helpers/` or `__mocks__/` directory, under no `src/` directory, and not test files themselves) and runs it on the base again: a test that only missed a fixture is judged by its behaviour. Production code is never copied. When it still does not load (it imports a module the PR adds), the script runs it on the head: if it loads there, every name it reports counts red, including an old name that would pass on the base; if it fails there too, it needs something neither tree has and the script exits 2 (`not verifiable`). A file with no describe/it/test call (all its tests built by a helper) is skipped with a warning. A changed `.rs` file that is not a Cargo integration test but adds a `#[test]` function (inline `#[cfg(test)]` tests) prints `KEEP-ONLY` (not verifiable by test name) and does not block. A file under `tests/integration-wasm/` runs with `vitest.wasm.config.ts`; if the config or the `packages/core/wasm/**/gwen_core_bg.wasm` artifact is missing (a local run without `pnpm build:wasm`) and the file adds a test name, the script exits 2. Run `pnpm build:wasm` before a local run of a WASM test. A test file that git records as a rename with a similarity index of 90 % or higher follows its previous path: `scripts/verify-red.sh` reads that file as the base copy, and the same names print `KEEP-ONLY` without a run on the base. Below an index of 90 % the file is new, unless `moveProof` matches it: `scripts/verify-red-moved.mjs` reads the diff of the pull request without renames, and a test file with moved lines and no failure prints `KEEP-ONLY` and is not run, whatever the rename score (the rule of the PR contract check). When that helper fails, `scripts/verify-red.sh` exits 2.

The label `no-red-check` skips `scripts/verify-red.sh`. It is allowed for a refactor of existing tests, a mechanical typing fix, or a test that pins behaviour the base already has. That third case is a missing verification line, or a change only observable through a rebuilt artifact, so the new test cannot be red on the base. It is allowed only when the PR body has a `## Verify red` section with, for each new test, the mutated line, the command, and the failing assertion line. The mutations were run on the head, and the reviewer reproduced at least one. The human applies the label, never the author. The maintainer alone applies `arch-exception` and `arch-map-approved`. The label never covers a behaviour change that the base TypeScript sources can observe. The reviewer checks why the label was set.

Limits of these checks (known, not enforced; the reviewer checks them):

- Contract: invisible characters outside `\p{Cf}` (U+034F combining grapheme joiner, U+FE0F variation selector) and homoglyphs (a Cyrillic `А`) hide a review word; a review outcome with none of the listed words (`LGTM, ready to merge`) passes. No-test spellings other than the listed ones (`N/A`, `manual check only`) pass next to a closing keyword. The n/a rule still accepts paths under `.github/` or `docs/` that are not in its code list: `.github/scripts/x.py`, `.rb`, a file with no extension, `docs/tsconfig.json`. The line-start rule outside tables and the colon rule are unconditional and reject some prose (`Verdict field renamed…`, `- verdict of the gate is unchanged`, `The judge returns a verdict: pass or fail.`). The cell, `is`, dash and em dash rules only know the listed conclusion words, read at the start of the value, and a condition or an alternative right after the first word (`ok only when …`, `green or red`, `rejected when …`) is read as field prose. So these self-written outcomes still pass: mid-sentence forms (`My verdict is fine`, `Final verdict — all good`, `My verdict - looks fine`, `My verdict is positive`, `My verdict is to merge`, `My verdict is a pass`, `Final verdict — no blockers`, `The verdict was ship it`, `The verdict is in: ship it`, `My verdict is that it can ship`), emoji (`Our verdict — 👍`, `My verdict is ✅`, `| Verdict | ✅ |`, `| Verdict | 👍 |`, `| Verdict | :white_check_mark: |`), cells (`| Reviewer verdict | Fine |`, `| x | verdict is fine |`), and a label line `Final verdict` with `Ship it` on the next line. True prose still rejected: a bare `pass` / `fail` value (`| row verdict | fail |`). The `## WASM size budget` section check, shared with `scripts/check-wasm-size.mjs`, still accepts that heading inside an HTML comment or a four-space indented code block. An Acceptance table inside a fence still counts for the cited command, the same way it counts for file::test pairs, and `listChangedFiles` uses `--diff-filter=AMR`, so a deleted or renamed-away root `wasm-size.json` is not seen by this rule.
- verify-red: the base copy of a changed file keeps its file name (the judge picks the Rust or JS scanner from the extension). A `bench/alloc/*.gate.ts` file is not run by verify-red: its Red proof row and the PR's `Allocation gate` job are the only evidence. Inline Rust tests (`#[cfg(test)]` in a source file) are not run per name (`KEEP-ONLY`); the Red proof row is the only evidence. A Cargo test file whose new tests are all `#[wasm_bindgen_test]` or `cfg(target_arch = "wasm32")`, or that runs 0 tests natively on the base and on the head, is `KEEP-ONLY` (not verifiable natively; `wasm-pack test` is not run); its Red proof row is still required, and another group of the same PR still blocks. `#[rstest]` and `#[test_case]` names in a Cargo test file are not placed by the scan: a passing one blocks, a failing one warns. `tests/common/mod.rs` is a helper module, not a test target, and is not a test file. A dynamic title kept from the base hides new values: `for (const n of ['old', 'brandnew']) test(n, …)` when the base has `test(n, …)`, a new row added to an old `test.each` table, and a renamed runner whose title matches an old `test.each('case %s')` pattern or reuses an old literal title all count as kept. A file whose tests all come from a helper is skipped. A pull request that adds a new dedicated config together with its test exits 2. The base lacks that config.
- wasm-dispose: flagged although released: engines kept in an array released in `afterEach`, engines from `Promise.all([createRealEngine(), …])`, an index loop (`engines[i].dispose()`), a handle pushed into an array after it is created. Not caught: an engine reached through `H?.createRealEngine` or `H.createRealEngine.bind(H)`, a release in a closure that is never called (`const later = () => handle.dispose();`), and these dead releases: `if ('a' === 'b')`, `(false) ? …`, `false && (handle.dispose())`, `if (!1)`, `if ("")`, `if (NaN)`, a `return` without a semicolon, a `break` before the release in a loop. An engine created in a `beforeEach` callback counts as released by an `afterEach` of the scope that holds that `beforeEach`. A release after `false &&`, `false ?`, behind `if` / `while` with a falsy literal, an always-false `||` or a literal comparison (`0 === 1`), or after `return …;` / `throw …;` in its block does not count. A release behind a condition that tests a binding or a local flag (`if (!disposed)`) counts.

The eight defect classes to make impossible:

- lifecycle methods core never calls
- global defaults that change behaviour
- panic/expect/unwrap in wasm exports
- unprefixed codes and lying comments
- unflagged breaking types
- CI not covering the PR or the shipped artifact
- missing uninstall and finally
- mock-only tests
