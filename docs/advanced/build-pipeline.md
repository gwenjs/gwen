---
title: Build Pipeline
description: How GWEN rewrites your source at build time, which calls it recognises, and the errors it can raise.
---

# Build Pipeline

`@gwenjs/vite` rewrites your game source before Vite bundles it. It injects readable names, wraps `await` in context callbacks, and hoists query arrays. It also reads the columns of a chunk row loop once. [`optimizer: false`](/advanced/vite-config#optimizer) turns both hoists off. You write plain GWEN code. The pipeline does the rest.

## How it works

- **One parse per module.** The `gwen:transform-pipeline` plugin parses each script module once (`packages/vite/src/pipeline/transform-pipeline.ts:332`). Every unit reads that same program.
- **Pure units.** A unit reads the program and returns a list of edits. It never writes the file and never parses again (`packages/vite/src/pipeline/transform-pipeline.ts:383-391`).
- **Edits applied together.** The pipeline collects the edits of every unit, then applies them in one step (`packages/vite/src/pipeline/transform-pipeline.ts:446`). Two edits on the same range raise `VITE:TRANSFORM_EDIT_CONFLICT`.
- **Runs first.** The plugin uses `enforce: "pre"` (`packages/vite/src/pipeline/transform-pipeline.ts:308`), so units see your source before other plugins.
- **Serve equals build.** The `transform` hook runs the same units in `vite dev` and `vite build`. Only the emitted asset files differ: they exist in a build (`packages/vite/src/pipeline/transform-pipeline.ts:352-356`).
- **No skipped module.** A module that cannot be parsed fails the build with `VITE:TRANSFORM_PARSE_FAILED` (`packages/vite/src/pipeline/parse.ts:69`).

## Units

`BUILT_IN_UNITS` lists the built-in units, in application order (`packages/vite/src/pipeline/registry.ts:13`). They run whatever the config, except `gwen:query-hoist`: [`optimizer: false`](/advanced/vite-config#optimizer) removes it.

| Unit | What it does |
|---|---|
| `gwen:async-context` | Wraps each `await`, `for await` and `await using` inside an async `onEnter`, `onExit`, `onPreload` or `withAsyncContext` handler. The typed `self.onEnter` of a scene factory counts as `onEnter`. |
| `gwen:system-name` | Inserts the variable name into `const Name = defineSystem(setup)`. |
| `gwen:actor-name` | Inserts the variable name into a `defineActor` declaration. `export default defineActor(…)` gets the file name and a short hash of the file's path from the project root (`hero-k3f9`), the same in dev and in release: a moved or renamed file renames its actor. A default export, and a call under `satisfies` or `as` at module scope, are named only if the call surely gives no name: the first argument is none, a function, `definePrefab()`, a `const` of it, or a named or default import of one from a script file outside `node_modules`. The build reads that file when it transforms the actor file. No `useActor` line then. As for a bare call, a second actor of that name on one engine is refused (`CORE:ACTOR_NAME_DUPLICATE`). |
| `gwen:prefab-name` | Gives `const Bullet = definePrefab(list)` the option `name: "Bullet"`. A `name` you wrote and options that are not an object literal are left as is. `prefab.disableNameInjection` of `gwenVitePlugin()` turns it off. |
| `gwen:layout-name` | Names `const Level1 = defineLayout(...)`. |
| `gwen:query-hoist` | Hoists the array of `useQuery([A, B])` to a module constant, unless `optimizer: false`. |
| `gwen:hot-path-warn` | Warns when `useQuery`, `useService` or `useWasmModule` is called inside a frame callback. It never edits the source. |

A plugin can add a unit before `buildStart` with `register()` on the pipeline. A module adds one with `kit.addSourceTransform`. The physics module, the physics plugins and `gwen()` do this:

| Unit | Registered by | What it does |
|---|---|---|
| `physics3d:bvh-prebake` | the `physics3d` module through `sourceTransforms` of `definePhysicsModule`, when `bvhPrebake` is `true` (`packages/physics3d/src/module.ts#sourceTransforms`, `packages/physics3d/src/transforms/bvh-prebake.ts#createBvhPrebakeTransform`) | Rewrites a relative `.glb` path given to `useMeshCollider` or `preloadMeshCollider`. |
| `gwen:variant-guard` | `gwen()`, once the config is resolved (`packages/vite/src/index.ts:235-241`) | Raises `VITE:VARIANT_REQUIRED` for a value import of a package whose `./module` declares a core build in `meta.coreBuild.id` (for example `physics2d`), when the resolved build differs, or the package is not in `modules` and brought by no module. It also raises `VITE:MODULE_NOT_LISTED` for a value import of a package that exports `./module` and that nothing installs (`packages/vite/src/transforms/unlisted-module.ts#createUnlistedCheck`). A value import in a file of the local plugins folder installs its package for the whole game. It reads a package on demand, found from the root up. It never edits. |
| `gwen:constant-calls` | `gwen()`, when a module has a `constantCalls` rule with a `check` | Runs that `check` on the constant data of each call of the rule, and stops the module when it refuses. It never edits. See [Constant calls](/kit/constant-calls). |

`gwenVitePlugin()` has no resolved config, so it does not run the guard (`packages/vite/tests/transform-pipeline/variant-guard.test.ts:284`). Only modules under the project root are checked.

`OPTIMIZER_UNITS` lists the units that run unless `optimizer: false`. They run after the built-in units (`packages/vite/src/pipeline/registry.ts:24`, `packages/vite/src/plugins/index.ts:89`). With `optimizer: false` they are not registered, and neither is the built-in `gwen:query-hoist`.

| Unit | What it does |
|---|---|
| `gwen:hoist-chunk-columns` | Reads each `chunk.get(Def)` of a chunk row loop once, before the loop. See [Hoisting column lookups](#hoisting-column-lookups). |

## Hoisting column lookups {#hoisting-column-lookups}

`chunk.get(Def)` inside a row loop is called again on every row. With `optimizer` on, `gwen:hoist-chunk-columns` reads each distinct `chunk.get(Def)` of an inner `for` once, in a `const` placed right before that `for`, and the loop uses the local. A `const pos = chunk.get(Position)` of your own keeps its name and becomes `const pos = _gwen_c0;`. The unit does not read `chunk.count` into a local, adds no number to the output, and finds nothing to change in its own output. Each generated name `_gwen_c<N>` is unique in the module: `N` counts up across systems and skips a name that the module already uses (`packages/vite/src/transforms/hoist-chunk-columns.ts:135`).

[`gwenLibrary()`](/api/vite#gwen-library) hoists the loops of a published kit the same way, and the kit then runs on the core that each game installs. For all of 1.x, `chunk.get`, `chunk.entityId` and `chunk.count` move no memory and release no query, and `get(D)` stays true until another call.

```ts
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { Position, Velocity } from "./components";

export const Mover = defineSystem("Mover", () => {
  const q = useQuery([Position, Velocity]);
  onUpdate((dt) => {
    for (const chunk of q) {
      for (let i = 0; i < chunk.count; i++) {
        chunk.get(Position).x[i] += chunk.get(Velocity).vx[i] * dt;
      }
    }
  });
});
```

The loop above becomes:

```ts
for (const chunk of q) {
  const _gwen_c0 = chunk.get(Position);
  const _gwen_c1 = chunk.get(Velocity);
  for (let i = 0; i < chunk.count; i++) {
    _gwen_c0.x[i] += _gwen_c1.vx[i] * dt;
  }
}
```

A call that runs your code or engine code, such as `emit`, can release the query or move the memory. A loop with such a call is still hoisted: nothing is read before the loop, a column is taken at its first use, and each call resets the locals. When the value of the call is used, a generated `let` holds it across the reset:

```ts
for (let i = 0; i < chunk.count; i++) {
  chunk.get(Position).x[i] += chunk.get(Velocity).vx[i] * dt;
  if (isOut(i)) emit("mover:out", i);
}
```

becomes:

```ts
let _gwen_c0;
let _gwen_c1;
let _gwen_r0;
for (let i = 0; i < chunk.count; i++) {
  (_gwen_c0 ??= chunk.get(Position)).x[i] += (_gwen_c1 ??= chunk.get(Velocity)).vx[i] * dt;
  if ((_gwen_r0 = isOut(i), _gwen_c0 = _gwen_c1 = undefined, _gwen_r0)) emit("mover:out", i), _gwen_c0 = _gwen_c1 = undefined;
}
```

A call in a rare branch keeps the gain. A call on every row gains little.

A loop is rewritten only when all seven preconditions hold. Otherwise it stays as you wrote it, and a dev build may [warn](#skipped-loops):

1. **Outer loop.** `for (const chunk of q)` with one `const` variable and no `await`. It is a direct statement of the function given to `onBeforeUpdate`, `onUpdate`, `onAfterUpdate` or `onRender`, and that call is a direct statement of a `defineSystem` or `defineActor` factory (`packages/vite/src/transforms/hoist-chunk-columns.ts:280`, `packages/vite/src/transforms/hoist-chunk-columns.ts:293`).
2. **Query.** `q` is a `const` that is a direct statement of the same factory, set by `useQuery([A, B])` with one array of plain names (`packages/vite/src/transforms/hoist-chunk-columns.ts:199`).
3. **Definitions.** Every `chunk.get(D)` has one name `D`, taken from that array, that is an import or a module-level `const`. `chunk` is the loop variable itself, not a local of the same name (`packages/vite/src/transforms/hoist-chunk-columns.ts:164`).
4. **Inner loop.** A `for` that is a direct statement of the outer body. Each one is judged alone.
5. **Body.** Only the forms of a plain numeric loop: arithmetic, `let` and `const`, assignment, `if`, nested `for`, calls (see the next rule), `chunk.count`, and member reads and writes on `chunk.get(D)` values. `as`, `satisfies`, `!` and parentheses are kept. Any other form, such as a template string, `new`, `await`, a function outside a call, `try`, a label or a destructuring, leaves the loop unchanged. The list is closed: a node type that is not named is refused (`packages/vite/src/transforms/hoist-allow-list.ts:174`).
6. **Calls.** `Math.*` and `chunk.entityId(i)`, with no `?.`, run no code of yours and move nothing: they reset nothing. Any other call is kept as written, arguments included: `addComponent`, `removeComponent`, `destroyEntity` and `createEntity` are calls like the others. A call that is a whole statement takes the reset after it (`emit(i), _gwen_c0 = undefined`). A used value is held in a generated local across the reset, as `isOut(i)` is in the example above; those locals are numbered like the column ones. An `await`, a `yield` or `eval` inside a call leaves the loop unchanged, and so does a member of its value (`f().x`). A loop that reads columns only inside calls is not touched. A statement that now starts with `(` gets a `;` before it when the statement above does not end with one. A loop left unchanged because of a call is logged as `P5` (`packages/vite/src/transforms/hoist-opaque-calls.ts:59`).
7. **No opt-out.** See below.

`// @gwen-no-optimize` before the outer `for`, before the frame call, before any statement around them, before an inner `for`, or before a statement inside an inner `for` keeps the loop as written; an inner loop with the directive on it or on a statement nested in it is left whole, and its siblings are still hoisted (`packages/vite/src/transforms/hoist-chunk-columns.ts:307`, `packages/vite/src/transforms/hoist-chunk-columns.ts:391`). See [Opting out](#opting-out).

### Skipped loops {#skipped-loops}

When `NODE_ENV` is not `production`, the unit warns [`VITE:CHUNK_LOOP_NOT_HOISTED`](/api/errors#vite-chunk-loop-not-hoisted) once per loop for a row loop that it leaves as written (P1 to P5) and that reads `chunk.get(Def)` on each row outside a call. For P1, P2 and P4, the row loop is an outermost loop of the body of a `for...of` over a `const` set by `useQuery`. The warning is at the row loop. It gives the line and source of the construct at fault, a reason and a fix. A later transform does not repeat it while the row loop, that construct and the reason stay the same, even on another line. A changed loop is told again, and so is a loop that was fixed then broken again. `// @gwen-no-optimize` silences it.

Every other loop is silent. A chunk loop that the unit does not inspect, as under an `if` in the callback or in a helper function, is silent.

With `optimizer: { debug: true }`, set in [`gwen.config.ts`](/advanced/vite-config#optimizer) or in the factory, the unit logs one line for each chunk row loop it inspects and leaves alone, through the Vite logger. `vite dev` and `vite build` log the same lines, in source order:

```text
[gwen:hot-path] skip src/systems/skipped.ts:8 — P5
```

`src/systems/skipped.ts` is the module path relative to the Vite root, `8` is the line of the loop, and `P5` is the first precondition it failed. An inner loop is judged in the order P7, P3, P5. The line is the outer `for...of` for P1, P2 and P4, the inner `for` for P3 and P5, and either one for P7. With `optimizer: true`, `{ debug: false }` or nothing set, no skip line is logged.

Some loops log nothing. A `// @gwen-no-optimize` before the first statement of the module, before the frame call, or before the factory statement that holds the outer loop hides the loop from the unit, so no line is logged (only a directive on the outer `for...of` itself logs P7). A frame callback given by reference, such as `onUpdate(step)`, has no loop to inspect. An inner loop with no `chunk.get(Def)` outside a call that passes every precondition has nothing to hoist, so it logs nothing either. A loop that already holds a `x ??= chunk.get(Def)` read is left alone and logs nothing.

## Which calls are recognised

A unit never matches a call by its text. It resolves the callee through the import binding of the module. A call counts when it resolves to a GWEN export listed in `CANONICAL` (`packages/vite/src/pipeline/canonical.ts:36`).

| Style | Example | Matched |
|---|---|---|
| Named import | `import { defineSystem } from '@gwenjs/core/system'` | Yes |
| Alias | `import { defineSystem as sys } from '@gwenjs/core/system'`, then `sys(...)` | Yes |
| Namespace | `import * as gwen from '@gwenjs/core/system'`, then `gwen.defineSystem(...)` | Yes |
| Auto-import | `defineSystem(...)` with no import, when it is in the auto-import list | Yes |
| Project barrel | `import { defineSystem } from './barrel'` where the barrel re-exports GWEN | Yes |
| Shadowed local | a local `function defineSystem() {}` hides the import | No |
| Member of another object | `utils.defineSystem(...)` where `utils` is not a namespace import | No |
| Another package | `import { defineSystem } from 'some-lib'` | No |

The rules live in `packages/vite/src/pipeline/resolve-callee.ts`: a namespace member needs a namespace import (`:192-199`), a local declaration wins over the import (`:215`), and an auto-import applies only to a name with no declaration (`:214`). A source outside `CANONICAL` never matches (`packages/vite/src/pipeline/canonical.ts:81-88`). The pipeline follows project barrels before units run (`packages/vite/src/pipeline/transform-pipeline.ts:351`). The scanners do not (see below).

## Per-frame lookups {#per-frame-lookups}

`gwen:hot-path-warn` logs a build warning when `useQuery`, `useService` or `useWasmModule` is called inside the function given to `onBeforeUpdate`, `onUpdate`, `onAfterUpdate` or `onRender` (`packages/vite/src/transforms/hot-path-warn.ts:60`). That function runs every frame, so the lookup does too. The unit reads the source and moves nothing. It logs once per call site, with the code `VITE:HOT_PATH_LOOKUP`, and the build never fails because of it (`packages/vite/src/transforms/hot-path-warn.ts:94`).

The rules:

- Names are the resolved GWEN functions, so an alias such as `useService as svc` is found.
- A `defineSystem` or `defineActor` inside the callback has its own setup. A lookup in that setup is not reported.
- Another function inside the callback, such as `forEach(() => ...)`, does not change the answer: the lookup is still per frame.
- A lookup in the arguments of the frame call, as in `onUpdate(useService("k").tick)`, runs once and is not reported.
- A function reference, as in `onUpdate(tick)`, has no body to read here, so nothing is reported.

Call the lookup once in the setup and use the captured value in the callback. For a service that may be absent or swapped, keep `optionalService(engine, key)` from the setup and read `.current` in the callback:

```ts
import { useEngine } from "@gwenjs/core";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { optionalService } from "@gwenjs/kit/plugin";

export const Audio = defineSystem("Audio", () => {
  const audio = optionalService(useEngine(), "audio");
  onUpdate(() => {
    audio.current?.play("tick");
  });
});
```

Each transform of a module logs its own lookup warnings (`packages/vite/src/pipeline/transform-pipeline.ts:440-444`), so a re-transform in `vite dev` logs them again.

## Opting out {#opting-out}

`// @gwen-no-optimize` turns the optimisation units off where it applies (`packages/vite/src/pipeline/opt-out.ts:27`). Only `gwen:query-hoist` (`packages/vite/src/transforms/query-hoist.ts:191`), `gwen:hot-path-warn` (`packages/vite/src/transforms/hot-path-warn.ts:70`) and `gwen:hoist-chunk-columns` (`packages/vite/src/transforms/hoist-chunk-columns.ts:391`) read it. To turn both hoists off for the whole game, set [`optimizer: false`](/advanced/vite-config#optimizer).

- **Exact token.** The comment text must be `@gwen-no-optimize` and nothing else. `// @gwen-no-optimize-later` and `// @gwen-no-optimize please` are not directives (`packages/vite/src/pipeline/opt-out.ts:32`).
- **Comment forms.** `// ...` and `/* ... */` work. A JSDoc `/** ... */` does not.
- **Whole module.** A directive before the first statement of the module, including the leading comment of that statement, covers the whole module (`packages/vite/src/pipeline/opt-out.ts:38`).
- **One node.** Elsewhere, a directive covers the node that follows it: a top-level statement, a frame call such as `onUpdate(...)`, or a statement inside a callback. For `gwen:hot-path-warn`, a directive above a statement inside a callback silences the lookups in that statement. For `gwen:query-hoist`, a directive counts on the top-level statement that holds the call, on the `useQuery(...)` call itself, or before the first statement; a directive on an inner statement of a callback silences `gwen:hot-path-warn` only. `isOptedOut` answers for the node it receives and does not consult its ancestors: each unit checks the enclosing nodes it cares about (`packages/vite/src/pipeline/opt-out.ts:41`).
- **Leading comment only.** Only the comment right before the node counts. If another comment sits between the directive and the node, the directive does not apply.

```ts
export const Audio = defineSystem("Audio", () => {
  onUpdate(() => {
    // @gwen-no-optimize
    const sfx = useService("audio");
  });
});
```

The other units do not read the directive: `gwen:async-context` wraps `await`, the name units insert names and `gwen:variant-guard` protects the build, so they are not optimisations. Kit source transforms do not see it: only the internal pipeline context has `isOptedOut` (`packages/vite/src/pipeline/types.ts:129`).

## Errors

The pipeline raises or logs these codes. Each page entry gives the cause and the fix.

| Code | When |
|---|---|
| [`VITE:TRANSFORM_PARSE_FAILED`](/api/errors#vite-transform-parse-failed) | A module has a syntax error. The message starts with `<file>:<line>:<column>`. |
| [`VITE:TRANSFORM_EDIT_CONFLICT`](/api/errors#vite-transform-edit-conflict) | Two units edit overlapping ranges in one module. |
| [`VITE:TRANSFORM_UNSUPPORTED`](/api/errors#vite-transform-unsupported) | `register()` is called after `buildStart`, or a unit meets a shape it cannot rewrite, such as a `useActor(Y)` whose `Y` is not at module scope. |
| [`VITE:VARIANT_REQUIRED`](/api/errors#vite-variant-required) | A module value-imports a package whose `./module` declares a core build that the resolved build does not allow, or that is not in `modules` and brought by no module. |
| [`VITE:HOT_PATH_LOOKUP`](/api/errors#vite-hot-path-lookup) | A warning, not an error: a lookup runs inside a frame callback. The build goes on. |
| [`VITE:CHUNK_LOOP_NOT_HOISTED`](/api/errors#vite-chunk-loop-not-hoisted) | A dev warning, once per loop: a row loop left as written reads `chunk.get()` on each row. |

## Scanners

Some build steps need facts about many files at once, not a rewrite of one. `@gwenjs/vite/scanners` answers them: scene names, `defineHooks` exports, `defineLayout` names, easing names and `loadWasmModule` names. The scanners share the pipeline rules:

- They parse with `parseModule`, so a file with a syntax error throws `VITE:TRANSFORM_PARSE_FAILED`. No file is skipped.
- An unreadable file throws the same code. The message is `<file> could not be read.` and `cause` is the Node error (`packages/vite/src/scanners/read.ts:39`).
- They match callees through import bindings. Bare calls need the `autoImports` option. The exception is `scanWasmModuleNames`: it matches the method name `loadWasmModule` on any object.
- They do not follow barrels: `followed` is empty (`packages/vite/src/scanners/read.ts:50`). Import the GWEN function from its package in a scanned file, or rely on auto-imports.

See [`@gwenjs/vite/scanners`](/api/vite#vite-scanners) for the signatures.

## Release WASM glue {#release-wasm-glue}

The WASM glue is the file `@gwenjs/core/wasm/<variant>/factory`. It loads the core binary. In a production build, `gwen:release-glue` gives the generated entry a smaller copy of it.

The copy leaves out two parts:

- `init`, the asynchronous loader of wasm-bindgen. The engine compiles the binary itself and calls `initSync`.
- The list of export names, `CONTRACT.rawExports`. The build has compared it with the binary beside the glue. If a name is missing, the list stays.

At load, the engine still compares the build id. So the binary of another build gives [`CORE:WASM_GLUE_MISMATCH`](/api/errors#core-wasm-glue-mismatch).

A binary that was changed and kept its build id is not found by that check. If the start needs an export that is gone, the game gets [`CORE:WASM_LOAD_ERROR`](/api/errors#core-wasm-load-error). Another missing export fails only at the first call that uses it.

These read the file as it is on disk:

- `gwen dev`;
- a build with `--mode development`;
- Node;
- a game that imports `@gwenjs/core/wasm/<variant>/factory` itself.
