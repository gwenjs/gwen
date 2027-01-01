---
title: Plugin Conformance
description: What @gwenjs/plugin-conformance checks, which files a plugin repository adds, and how its CI calls the reusable conformance workflow.
---

# Plugin Conformance

`@gwenjs/plugin-conformance` checks that a plugin repository follows the rules of the framework. This page lists what it checks, what a plugin repository adds, how the CI job calls it, and where each error code is explained.

## Overview {#overview}

The package has four parts.

- The static checks, run by the `gwen-conformance` command.
- The runtime checks. `describePluginConformance` from `@gwenjs/plugin-conformance/vitest` registers them in the test suite of the plugin. `runPluginConformance` from `@gwenjs/plugin-conformance/runtime` returns the same findings as data.
- The reusable workflow `plugin-conformance.yml`, which runs both parts in CI.
- The [drawing suite](#drawing), for a renderer. The workflow does not run it.

The package lives in the gwen monorepo. It is a dev tool, not a runtime plugin: a plugin repository lists it in `devDependencies`.

The package root also exports `runComposableSurfaceSuite`. See [Test the composable surface](/kit/custom-plugin#test-the-composable-surface) for that suite. The [package README](https://github.com/gwenjs/gwen/blob/v1-alpha/packages/plugin-conformance/README.md) is the full reference.

## Files a plugin repository adds {#files}

A plugin repository adds seven things.

1. A `devDependencies` entry for `@gwenjs/plugin-conformance`, pinned to an exact version. The self-test plugin in `.github/selftest/plugin` pins it to the same version as `@gwenjs/core`, `@gwenjs/kit` and `@gwenjs/schema`.
2. `public-api.snap.json` at the root of the repository. Build the package, then run `gwen-conformance check --write` to write it. A second write changes no byte.
3. README text that names every name of the snapshot. The `readme` check wants each name as a whole identifier.
4. `tests/plugin.conformance.test.ts`, with the content below.
5. The `gwen` block of `package.json`. Set `"type": "plugin"`. Add `hookNamespace` when the plugin has hooks, `errorPrefix` (an upper-case prefix such as `TINT`) for the error codes of the plugin, and `provides` and `requires` when it has them. The runtime row `RD1` compares `provides` and `requires` with the plugin factories.
6. A committed `pnpm-lock.yaml`. With `stack: true`, the job passes `--lockfile-base HEAD` and compares the lockfile with the commit.
7. The `conformance` job, listed in the `needs` of the `ci-status` job. See [The reusable workflow](#workflow).

The test file is three lines:

```ts check
import { describePluginConformance } from "@gwenjs/plugin-conformance/vitest";

describePluginConformance({ packageName: "@scope/plugin", factories: [{ export: "Plugin" }] });
```

The `gwen` block looks like this:

```json
{
  "gwen": {
    "type": "plugin",
    "hookNamespace": "myplug",
    "provides": ["myplug:service"]
  }
}
```

The directory `.github/selftest/plugin` of the gwen repository is a worked example. It holds a `package.json` with `gwen.type`, the test file above and a `public-api.snap.json`.

A package with a `./module` export can add `"moduleOptional": true` to this block: its module is then optional. A game may import the package by value without listing that module, when each required peer dependency that has a module is installed. `@gwenjs/app` and its dependencies do not count. Otherwise the build fails with `VITE:MODULE_NOT_LISTED`. Any value but `true` counts as absent.

A run with the stack can write a local registry URL into the lockfile. Before each push, run `git grep -n 127.0.0.1 -- pnpm-lock.yaml package.json .npmrc`. It must print nothing.

## The reusable workflow {#workflow}

Call the workflow from a job named `conformance`. The job is a required status.

```yaml
jobs:
  conformance:
    uses: gwenjs/gwen/.github/workflows/plugin-conformance.yml@v1-alpha
```

A full commit SHA of gwenjs/gwen is also accepted as the ref. `scripts/check-governance.mjs` of the gwen repository fails on a `uses:` line whose ref is not a full commit SHA, except for `./` paths. A repository that runs the same check pins the workflow by SHA. Write the SHA of the commit you want in place of the placeholder:

```yaml
jobs:
  conformance:
    uses: gwenjs/gwen/.github/workflows/plugin-conformance.yml@<full-commit-sha>
```

The ref after `@` chooses the workflow file. The input `gwen-ref` chooses the stack: the job reads `scripts/stack` at that ref and downloads the tarballs of the latest green push run of `ci.yml` on that branch. A pinned workflow file therefore still tests against the latest green `v1-alpha`. A pinned workflow gets the [registry entry check](#workflow) only once its pin moves to a commit that holds it.

### Inputs and secret

All inputs are optional.

| Name | Type | Default | Meaning |
|------|------|---------|---------|
| `gwen-ref` | string | `v1-alpha` | Ref of gwenjs/gwen for `scripts/stack`. A branch name when the stack run is looked up. |
| `stack` | boolean | `true` | Install the framework from the stack tarballs. `false` installs from the lockfile. |
| `stack-from-current-run` | boolean | `false` | Take `stack-tarballs` from the current workflow run. The gwen self-test uses it. |
| `profile` | string | `plugin` | Profile of `gwen-conformance`, `plugin`, `package` or `kit`. |
| `publish` | string | `""` | Repository names of gwenjs, separated by spaces, published in the throw-away registry before the install. Stack only. |
| `node-version` | string | `"22"` | Node.js version. |
| `working-directory` | string | `"."` | Directory of the package, relative to the repository root. |
| `repository` | string | `""` | Repository to check out, as `owner/name`. Empty checks out the calling repository. The gwen matrix job uses it. |
| `ref` | string | `""` | Ref of that repository. Empty is its default ref. The gwen matrix job passes `integration/hooks`. |
| `stack-token` (secret) | secret | `github.token` | Token that can read the actions of gwenjs/gwen. The secret is optional. |

The workflow sets `permissions: contents: read`. The job times out after ten minutes.

### What the job does

The job stops at once when `profile` is not `plugin`, `package` or `kit`, or when a name in `publish` does not match `[A-Za-z0-9-]+`. Then:

- With `stack: true`, it fetches `scripts/stack` from gwenjs/gwen and finds the latest green push run of `ci.yml` on `gwen-ref`. A list of runs from GitHub can be old, so it reads the last 60 commits of the branch from git and asks for the run of each commit. It stops with `old answer of GitHub` when a commit has a GitHub Actions check and no push run. It downloads `stack-tarballs` from that run. Inside the throw-away registry that `scripts/stack/registry.mjs` serves, it runs `pnpm build` and `pnpm exec gwen-conformance check --profile "$PROFILE" --lockfile-base HEAD`. For profiles `plugin` and `kit`, it then runs `pnpm test` and `pnpm run --if-present test:wasm`. With `publish` set, each named repository is built and published in that registry first, and the job takes the `@gwenjs` entries out of `pnpm-lock.yaml` before the install. The other entries stay.
- With `stack: false`, it runs `pnpm install --frozen-lockfile` and `pnpm build`. Then it runs the same check without `--lockfile-base`, and the same tests for profiles `plugin` and `kit`. It does not use `publish`.

With `stack: true` and no `repository`, one more step runs after the tests: "Check the registry entry". [gwenjs/modules](https://github.com/gwenjs/modules) is the registry of gwen packages. The step compares `provides`, `requires` and `hookNamespace` of the `gwen` field of your `package.json` with the entry of your package there, on the branch `integration/hooks`. The entry is in `registry.json`, or in `pending.json` for a package that is not on npm yet; a package with no entry passes.

When the two differ, the job fails only in the pull request that changes the field. Any other run with a gap gets a warning. To change a value, first open a pull request on gwenjs/modules, branch `integration/hooks`, that writes the new value in the entry; once it is merged, run the job again, and merge your plugin after it. gwen installs both branches together, so the stack job of its own CI is red between the two merges: keep that time short.

When gwenjs/modules cannot be read, a warning says `not compared`: nothing was compared and the job does not fail for it. The step reads that repository with no token, so a pull request from a fork has the same check. With `stack: false` there is no comparison.

Add `conformance` to the `needs` of the `ci-status` job of your repository. gwen does the same for its own self-test in `.github/workflows/ci.yml`.

## The gwen-conformance command {#cli}

```sh
pnpm exec gwen-conformance check [--profile plugin|package|framework|kit] [--write] [--lockfile-base <ref>]
```

The default profile is `plugin`. Each option may be given once, in any order. `--write` rewrites `public-api.snap.json` from the build before the checks compare it. `--lockfile-base` takes a git ref. The value is required, and it must not be empty or start with `-`. Profile `kit` runs all the checks of `plugin`, `kit-entries` and `kit-names`, but `gwen.type` is `"kit"`, a kit imports plugins by their public entries, no kit imports a kit and no plugin imports a kit.

The command prints one line per finding, then a summary line:

```text
<code> <file>:<line> <message>
CONFORMANCE: <n> findings (<k> checks)
```

The file and the line are left out when a finding has none. The exit code is 0 when `n` is 0 and 1 when `n` is above 0. It is 2 for an unknown command, an unknown option, a repeated option, a bad `--profile` value, or a bad `--lockfile-base` value. A `--lockfile-base` ref that does not resolve is not a usage error: it is an `INVALID_SPEC` finding, and the exit code is 1.

Profile `package` is for a package that is not a plugin. It runs `exports`, `snapshot-values`, `snapshot-types`, `publint`, `attw`, `readme`, `manifest` and `lockfile` when `--lockfile-base` is set. Profile `package` skips `imports`, `augment`, `hooks`, `error-prefix`, `test-mocks`, `peers`, `side-effects`, `module-types`, `kit-entries`, `kit-names`, `compiled` and `free-names`, which are the rules of a plugin or a kit. The workflow does not run `pnpm test` for profile `package`. `gwenjs/cli` uses it.

Profile `framework` runs `peers` only. On `@gwenjs/physics2d`, `@gwenjs/physics3d`, `@gwenjs/physics-core`, `@gwenjs/renderer-core` and `@gwenjs/camera-core`, a framework package in `dependencies` or `optionalDependencies` is `CONFORMANCE:PEER_RANGE`, except `@gwenjs/math`. On a package that is not private, an exact pin (`workspace:*` or a fixed version) of a framework package is the same code. `workspace:^` and a semver range pass. A peer does not need a devDependency.

## Static checks {#static-checks}

The checks run in the order of this table. The report lists only the checks that ran. `publint`, `attw`, the snapshot checks, `readme`, `side-effects`, `module-types`, `kit-entries`, `compiled` and `free-names` run only when `exports` has no finding. A plugin or a kit not built by `gwenLibrary()` passed before, and now gets `CONFORMANCE:NOT_COMPILED`.

| Check | What it checks | Profile |
|-------|----------------|---------|
| `exports` | Every string target starts with `./` and is a file inside the package. `types` is the first key of a condition object. `./internal` entries are rejected. Profiles `plugin` and `kit` also require `.` and `./module`. | `plugin`, `package`, `kit` |
| `snapshot-values` | The values of `public-api.snap.json` equal the values of the built types of every subpath. A value that starts with a single `_` is a private export. | `plugin`, `package`, `kit` |
| `snapshot-types` | The types of `public-api.snap.json` equal the built types. Nothing is written unless `--write` is given. | `plugin`, `package`, `kit` |
| `publint` | `publint --strict` reports no message. Warnings count as errors. | `plugin`, `package`, `kit` |
| `attw` | `attw --profile esm-only` reports no problem on the tarball that `npm pack --ignore-scripts` makes. Lifecycle scripts do not run, so build the package first. | `plugin`, `package`, `kit` |
| `readme` | Every name of the snapshot appears in `README.md` as a whole identifier. | `plugin`, `package`, `kit` |
| `imports` | Each import of `src` and of the tests is on the allow-list. In `dist`, only a specifier with an `internal` or `wasm` segment is reported. See [Imports](#imports). | `plugin`, `kit` |
| `augment` | No `declare module` names a framework package other than `@gwenjs/schema`. No `GwenProvides` key duplicates a key that the framework or a base already declares. | `plugin`, `kit` |
| `hooks` | `gwen.hookNamespace` is a valid name that is not reserved. Every declared hook starts with `<hookNamespace>:`. Every emitted hook is declared. | `plugin`, `kit` |
| `error-prefix` | Runs when `gwen.errorPrefix` is set. It is an upper-case name (`^[A-Z][A-Z0-9_]*$`), it is neither the `errorPrefix` of an installed base of `gwen.extends` nor a prefix of another package in `GWEN_ERROR_NAMESPACES`, and every code literal (`new <X>Error("PREFIX:CODE")`) of a non-test `src` file has that prefix. | `plugin`, `kit` |
| `test-mocks` | A test file makes no `mock` or `doMock` call of `vi` on an `@gwenjs/` package other than the package itself, and a vitest or vite config sets no `@gwenjs/` alias. | `plugin`, `kit` |
| `peers` | `peerDependencies` hold the framework range, and `dependencies` hold no framework package except `@gwenjs/math`. A framework `devDependencies` entry is an exact version. Every declared peer is used in `src`. | `plugin`, `kit` |
| `side-effects` | `sideEffects` of `package.json` is `false` or a list of files. A bundle of a file that only imports a code entry keeps no code of the package, except the listed files. Only script code is checked, not CSS. Profile `kit` also refuses a kept `define*`: a `define*` call of `#gwen/*` or `@gwenjs/*` that runs on import and stays in the bundle, in a listed file too. `./module` is not read, and `defineGwenModule` is not refused. Write `/* @__PURE__ */` before the call. A call written inside a function is not read. | `plugin`, `kit` |
| `module-types` | A module file that imports the built `./module` and returns a call of it emits its declarations: `./module` exports the types of the call. | `plugin`, `kit` |
| `kit-entries` | Follows the relative imports of each code entry of `exports`, in the built `.js` and `.d.ts`. Every package an entry reaches is in `peerDependencies` or `dependencies`. In its `.js`, `.` reaches an optional peer only behind `import()`, and reaches neither `#gwen/visual` nor `#gwen/hud`. Its types name no optional peer. `./module` loads no optional peer with a static import. No other entry needs two optional peers or more. `./module` brings a required package (by a `<package>/module` import or a slot of `modules()`) only if another entry imports it; the check runs the built `./module` to read its slots. A package made a required peer and imported by game code is allowed: a human choice. Not followed: a missing file, a self import, a computed `import()`. A `*` entry and a `#` alias of the package are read only to know what the kit imports. | `kit` |
| `kit-names` | Each name that a game shares has the prefix `<gwen.hookNamespace>:`; the name of a plugin may be the namespace alone. It reads the script files of `src`, test files excepted: the string given to a `define*` of `#gwen/*` or `@gwenjs/*` (first argument, or `name` of a first object), the `name` that a `definePlugin` or `defineRendererService` factory returns, the key of `engine.provide` (or of `provide` on the first parameter of a `setup`), and `name` and `provides` of `addPlugin`. It reads `gwen.provides` too. `defineAsset`, `defineCollisions`, `defineGwenModule`, `definePhysicsModule` and `definePrefab` give no name. A name that is not a literal is not seen, nor are the action keys of `defineInputSchema`: write their prefix yourself. | `kit` |
| `compiled` | Every built script that `exports` reaches (relative imports, patterns and `#` aliases) was compiled by [`gwenLibrary()`](/kit/publish-a-kit): no name, `deps` or async context is missing. The rule is the one of `@gwenjs/vite`, an optional peer dependency, loaded when a built file contains one of the words the rule reads, even in a comment. An async context counts only when a handler calls a function by its name after an `await`: a method of an object that needs the engine, `new Foo()`, `(0, f)()`, a tagged template and a function declared with `var` in a nested block are not seen. One finding for the package. | `plugin`, `kit` |
| `free-names` | A built script that `exports` reaches reads no name of a framework entry (see [Imports](#imports)) that it neither declares nor imports. A game applies no auto-import to `node_modules`, so the player would get a `ReferenceError`. One finding for each name, at its first use, with the import to write. A name that only a module of a satellite gives, such as `useInput` of `@gwenjs/input`, is not seen. | `plugin`, `kit` |
| `manifest` | `gwen.type` is `"plugin"` for profile `plugin` and `"kit"` for profile `kit`. `license` and a LICENSE file are present. `gwen.extends`, `gwen.provides` and `gwen.requires` are well formed. | `plugin`, `package`, `kit` |
| `lockfile` | With `--lockfile-base`, no third-party package of `pnpm-lock.yaml` is added, removed or resolved to other versions. Without `pnpm-lock.yaml`, or with a `lockfileVersion` other than 9.0, it reports `INVALID_SPEC`. | `plugin`, `package`, `kit` |

## Runtime checks {#runtime-checks}

`describePluginConformance(spec)` registers one row per check and per factory. The title of such a row is the row id, its name and the export in parentheses, for example `R1 shape (Plugin)`. `R10`, `RD1`, `RB1` and `R12` are package rows: they run once and their title has no export. The rows load the built entry named in `exports`, never `src`. Build the package before `vitest` runs.

A fuller spec looks like this:

```ts check
import { CameraCorePlugin } from "@gwenjs/camera-core";
import { describePluginConformance } from "@gwenjs/plugin-conformance/vitest";

describePluginConformance({
  packageName: "@scope/plugin",
  factories: [{ export: "Plugin", options: { speed: 2 }, invalidOptions: { speed: -1 } }],
  frameworkProviders: [CameraCorePlugin],
  variant: "light",
  frames: 5,
  fixture(engine) {
    engine.createEntity();
  },
});
```

| Field | Meaning |
|-------|---------|
| `packageName` | The `name` of `package.json`. |
| `factories` | At least one `{ export, options?, invalidOptions? }`. Each `export` is a factory of the built entry. |
| `root` | The package directory. The default is the working directory. |
| `official` | Whether the package is official. The default follows a `packageName` that starts with `@gwenjs/`. |
| `frameworkProviders` | Framework plugins to install before the package. |
| `fixture` | Runs before the first frame. It receives the engine. |
| `frames` | How many frames to advance. An integer of 1 or more. The default is 3. |
| `variant` | `"light"`, `"physics2d"` or `"physics3d"`. |
| `bases` | Built bases, installed in this order, as `{ packageName, export, options? }`. |

A problem in the spec, or a package that cannot be loaded, is an `INVALID_SPEC` finding. `runPluginConformance` does not throw, and `checks` stays empty.

| Row | Check | Runs | What it checks |
|-----|-------|------|----------------|
| `R1` | `shape` | each factory | The export is a function that returns a plugin with only known keys. Reports `RUNTIME_SHAPE`. |
| `R2` | `requires` | each factory | The plugin installs alone: the installed plugins are the baseline plus its own name. Reports `RUNTIME_REQUIRES`. |
| `R3` | `provides` | each factory | Every declared service key is provided. Reports `RUNTIME_PROVIDES`. |
| `R4` | `frames` | each factory | The frames are quiet: no event at `warning`, `error` or `fatal`, and no logger entry at `warn` or `error`. The engine's frame-budget warning is not counted: it reads the wall clock. Reports `RUNTIME_FRAME_EVENT`, `RUNTIME_DEV_WARNING` or `RUNTIME_PER_ENTITY_PATH`. |
| `R5` | `remove` | each factory | After `unuse`, no service key is injectable and no hook listener is left. Reports `RUNTIME_REMOVE_LEAK`. |
| `R6` | `reentry` | each factory | `use`, `unuse`, then `use` again resolves. Reports `RUNTIME_REENTRY`. |
| `R7` | `two-engines` | each factory | Two engines get two service objects, and `unuse` on one leaves the other intact. Reports `RUNTIME_TWO_ENGINES`. |
| `R8` | `stop` | each factory | After `engine.stop()`, no listener or plugin is left over the baseline. Reports `RUNTIME_TEARDOWN`. |
| `R9` | `options` | a factory with `invalidOptions` | `engine.use` rejects those options with `CORE:PLUGIN_OPTIONS_INVALID`. Reports `RUNTIME_OPTIONS`. |
| `R10` | `module` | `exports` has `./module` | The default export is a module named like the package, and its `addPlugin` declarations name factories of the package. Reports `RUNTIME_MODULE`, or `RUNTIME_REQUIRES` for a `requires` value. |
| `RD1` | `manifest-contract` | `gwen.type` is `"plugin"` | `gwen.provides` and `gwen.requires` equal what the factories provide and require. Reports `MANIFEST`. |
| `RX1-RX5` | `extension` | `spec.bases` is not empty | The extension rules for each factory. See [Extensions](#extensions). Reports `RUNTIME_EXTENSION`. |
| `RX6` | `requirement-form` | `spec.bases` is not empty | Each base is named in `requires.plugins` in object form. Reports `RUNTIME_REQUIRES`. |
| `RB1` | `base-surface` | `exports` has `./extension` | The package exposes its extension API as a service. Reports `RUNTIME_EXTENSION_API`. |
| `R11` | `hooks` | each factory | Every hook emitted at runtime is declared. Reports `HOOK_UNDECLARED`. |
| `R12` | `composable` | the package | Each `use*` and `on*` export throws a context error when called outside a context. Reports `RUNTIME_COMPOSABLE_CONTEXT`. |

## Imports {#imports}

A plugin imports only public entries of the framework. The table below copies them. The kit reads its allow-list from `packages/plugin-conformance/src/framework-entries.generated.ts`. `pnpm generate` in `packages/plugin-conformance` writes that file from the public snapshots of the framework packages, so nobody edits it by hand.

| Package | Entries a `src` file may import | Entries only a test may import |
|---------|---------------------------------|--------------------------------|
| `@gwenjs/schema` | `@gwenjs/schema` | |
| `@gwenjs/kit` | `@gwenjs/kit`, `@gwenjs/kit/plugin`, `@gwenjs/kit/module` | |
| `@gwenjs/core` | `@gwenjs/core`, `@gwenjs/core/system`, `@gwenjs/core/actor`, `@gwenjs/core/scene`, `@gwenjs/core/tween`, `@gwenjs/core/zone`, `@gwenjs/core/store`, `@gwenjs/core/system/module`, `@gwenjs/core/actor/module`, `@gwenjs/core/scene/module`, `@gwenjs/core/tween/module` | `@gwenjs/core/node`, `@gwenjs/core/testing` |
| `@gwenjs/math` | `@gwenjs/math` | |
| `@gwenjs/renderer-core` | `@gwenjs/renderer-core`, `@gwenjs/renderer-core/module` | `@gwenjs/renderer-core/testing` |
| `@gwenjs/camera-core` | `@gwenjs/camera-core`, `@gwenjs/camera-core/module` | |
| `@gwenjs/physics-core` | `@gwenjs/physics-core` | |

A test-only entry in `src` is `IMPORT_FORBIDDEN_ENTRY`. These packages are forbidden whatever the entry:

| Package | Exception |
|---------|-----------|
| `@gwenjs/app` | A test file may import the root when `devDependencies` lists it, to run a real build. |
| `@gwenjs/vite` | A test file may import the root when `devDependencies` lists it, to run a real build. |
| `@gwenjs/physics2d` | None. |
| `@gwenjs/physics3d` | None. |
| `@gwenjs/physics3d-fracture` | None. |

The other findings of `imports`:

- An `/internal` entry, or a `wasm` segment, is `IMPORT_INTERNAL`.
- A `dist/` or `src/` path, or a subpath that is not an entry of a framework package, is `IMPORT_DEEP`.
- Any other `@gwenjs/*` plugin package is `IMPORT_FOREIGN_PLUGIN`.
- A name that the entry does not export is `IMPORT_NOT_PUBLIC`.
- A package that `peerDependencies` does not declare is `IMPORT_UNDECLARED`. A test file may use `devDependencies` too.

A [contract entry](/kit/custom-module#contract-entries), `#gwen/visual`, `#gwen/hud` or `#gwen/backdrop`, is accepted. No package provides it, so `imports` asks no package for them, and a name the entry lacks is `IMPORT_NOT_PUBLIC`. A package that imports `#gwen/visual` lists a `@gwenjs/*` package in its `dependencies`, `peerDependencies` or `devDependencies`. The server build and Vitest then bundle it, so the entry resolves there too. `peers` counts such an import in `src` as a use of the `@gwenjs/core` peer. The runtime check has no renderer: each name of an entry loads, and a call throws.

The `peers` check compares each framework peer with its range in `FRAMEWORK_RANGES`. The linked group uses `CORE_RANGE`. A framework `devDependencies` entry must be an exact version.

## Extensions {#extensions}

A plugin layered on another plugin names the base in `gwen.extends` and imports only `<base>/extension` from it. The full rule is rule 7 of [CONTRIBUTING.md](https://github.com/gwenjs/gwen/blob/v1-alpha/CONTRIBUTING.md). [Extending a Plugin](/kit/extending-a-plugin) explains it with an example.

The checks that read `gwen.extends` report `EXTENSION_ENTRY`, `EXTENSION_PEER`, `EXTENSION_OFFICIAL` and `BASE_NOT_EXTENSIBLE`. The runtime rows RX1 to RX6 run when `spec.bases` lists the built bases. The row RB1 runs when the package exports `./extension`.

## Drawing suite {#drawing}

A renderer of [`#gwen/visual`](/api/visual) runs this suite. It compares the pixels of a real page with a canvas 2D reference drawn by the same browser. It checks boxes and pictures (`useImage`): the page loads its pictures with `preloadImage` before it says it is ready. It checks flips, tint, repeat, anchor, smooth pictures and an `order` set later: `reorder` and `picture-reorder` call `set` with a new `order` on a look that was on the screen. Size, frame, opacity, tint and colour are also set on a look already on the screen. A look whose scene sleeps is not drawn.

The test app is a folder of the renderer repository, for example `tests/drawing/`, with the six files below. The repository lists `@gwenjs/plugin-conformance`, `@gwenjs/app` and `@playwright/test` in `devDependencies`. Besides them, `package.json` only gets the script of the suite, `"test:drawing": "playwright test -c tests/drawing"`. The CI adds the CLI (see below): the lockfile does not change for the CLI. The config brings the module that [implements](/kit/custom-module#contract-entries) `visual`.

```ts
// gwen.config.ts
import { defineConfig } from "@gwenjs/app";
import renderer from "@my-scope/renderer/module";

export default defineConfig({
  modules: [renderer()],
  mainScene: "main",
  vite: { preview: { host: "127.0.0.1", strictPort: true } },
});
```

```ts
// src/scenes/main.ts
import { defineScene } from "@gwenjs/core/scene";
import { drawingPage } from "@gwenjs/plugin-conformance/drawing-page";
import * as visual from "#gwen/visual";

export const Main = defineScene("main", drawingPage(visual));
```

```ts check
// src/scenes/cover.ts
import { defineScene } from "@gwenjs/core/scene";

export const Cover = defineScene("drawing-cover", () => {}, { overlay: "modal" });
```

```ts
// src/scenes/under.ts
import { defineScene } from "@gwenjs/core/scene";
import { drawingPage } from "@gwenjs/plugin-conformance/drawing-page";
import * as visual from "#gwen/visual";

export const Under = defineScene("drawing-under", drawingPage(visual), { keepAlive: true });
```

The page starts by `drawing-under`, which draws a look, then pushes the main scene over itself and sleeps. Without this scene, or without `keepAlive`, the one finding says so.

```ts
// playwright.config.ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testMatch: "*.pw.ts",
  use: { baseURL: "http://127.0.0.1:4191" },
  webServer: {
    command: "../../node_modules/.bin/gwen build && ../../node_modules/.bin/gwen preview --port 4191",
    wait: { stdout: /Preview ready at/ },
  },
});
```

```ts
// drawing.pw.ts
import { expect, test } from "@playwright/test";
import { checkDrawing, DRAWING_VIEWPORT } from "@gwenjs/plugin-conformance/drawing";

for (const density of [1, 2]) {
  test.describe(`density ${density}`, () => {
    test.use({ viewport: DRAWING_VIEWPORT, deviceScaleFactor: density });

    test("the renderer draws the boxes", async ({ page }) => {
      await page.goto("/");
      expect(await checkDrawing(page, { density })).toEqual([]);
    });
  });
}
```

- `webServer` waits for the line that the preview prints, not for a `url`: with a `url`, another program on the port would pass for the game while it builds. `strictPort` stops the preview when the port is taken.
- `tests/drawing/` is only an example: the folder is free. A repository with import rules on `tests/` uses, for example, `fixtures/app-drawing/`. Keep it two levels deep, for the `../../` of the commands.
- Run `../../node_modules/.bin/gwen`: in this folder `pnpm exec gwen` is not found.
- `gwen build` writes `.gwen/`, `dist/`, `tsconfig.json` and `.gitignore` in the test folder. Commit `tsconfig.json` and `.gitignore`, formatted. The next build leaves them as they are.
- You must leave this folder out of a type check of `tests/` that runs before `dist` is built: the config imports the built renderer.
- In a CI with the stack, `@gwenjs/cli` is not in `stack-tarballs`. The job that runs the suite publishes it with `--publish https://github.com/gwenjs/cli` of `scripts/stack/registry.mjs run`. It then adds it just before the suite with `--cmd "pnpm add -D @gwenjs/cli"`, in its throw-away copy of the repository. Never commit that change: else every repository that installs this renderer from the stack would have to publish the CLI first. `plugin-conformance.yml` needs no `publish`.

Each finding has the code `CONFORMANCE:DRAWING` and names a case: `size`, `anchor`, `anchor-outside`, `order`, `opacity`, `visible`, `round`, `rotation`, `scale`, `sleep`, `pool`, `modal-pool`, `equal-order`, `half-order`, `picture-frame`, `picture-flip-x`, `picture-flip-y`, `no-transform`, `picture-tint`, `picture-opacity`, `picture-repeat`, `picture-anchor`, `picture-rotation`, `picture-scale`, `picture-pixelated`, `picture-smooth`, `picture-order`, `reorder`, `picture-reorder`, `tint-turned`, `size-none`, `size-side`, `size-repeat`, `size-set`, `picture-svg`, `pool-no-transform`, `modal-pool-no-transform`, `woke`, `reused`, `scene-sleep`, `picture-frame-repeat`, `picture-late-size`, `picture-late-frame`, `picture-late-opacity`, `picture-late-tint`, `box-late-size`, `box-late-color`, `picture-svg-stretch`, `picture-svg-bands`. A finding with no case name says why nothing was compared. A channel of a pixel may differ by 24 of 255, and more within 1 CSS px of the edge of a round or turned shape. `picture-svg` draws an SVG that has a `viewBox` and no size. Each browser sizes such a file its own way: if this case fails, load the pictures with `pictureOf` of `@gwenjs/renderer-core`. `picture-svg-stretch` draws an SVG that says its size at another ratio than its own, whole and by a `frame`: it proves that the picture fills its box. `picture-svg-bands` does the same with a file whose `viewBox` has another ratio than its size: it proves that the sides the file keeps around its `viewBox` are drawn too. If one fails, draw the file at its own size on a canvas, then stretch the canvas, and never write `preserveAspectRatio` in the file.

`picture-smooth` has its own rule, as renderers mix texels their own way. A pixel that differs from the reference passes when each of its channels is between the texels around it, within 24. Midway between two texels far apart it must also be away from both, so hard pixels fail. The measure, in a probe: between an HTML renderer and one that mixes in linear light, 540 pixels differ by more than 24, at density 1, by up to 104 of 255. Between HTML and a canvas 2D, no pixel does: 16 at most. Probe of 2026-12-28, its log `probe-1.log`, not in this repository.

## HUD suite {#hud}

A renderer of [`#gwen/hud`](/api/visual) runs this suite. It reads screenshots of a real page, never its elements. Make a test app like that of the drawing suite, in its own folder, without `under.ts`. Its config brings the module that implements `hud`. In `src/scenes/main.ts`, the content of the main scene is `hudPage(hud)`: `hud` is `import * as hud from "#gwen/hud"`, and `hudPage` comes from `@gwenjs/plugin-conformance/hud-page`. The page covers itself with the modal scene `hud-cover`:

```ts
// src/scenes/cover.ts
import { defineScene } from "@gwenjs/core/scene";

export const Cover = defineScene("hud-cover", () => {}, { overlay: "modal" });
```

The test expects `[]` from `checkHud(page, { density })`, of `@gwenjs/plugin-conformance/hud`, at density 1 and 2. The viewport is `DRAWING_VIEWPORT`, of the same entry, and `deviceScaleFactor` is the density. Each finding has the code `CONFORMANCE:DRAWING` and names a case. One with no case name says why the page was not read. A pixel is ink when a channel differs by more than 24 of 255 from the page with no text.

- `corner`: a text is in its corner, in that half and in the top half of the screen.
- `same-name`: two callers of one name have one text each.
- `stack`: the texts of a corner are stacked, the first created on top; it does not move for the next one.
- `empty`: a text that is `""`, or was never set, takes no place.
- `set-again`: `set` replaces the text.
- `escaped`: a text is not markup: `<b>x</b>` shows as written.
- `spaces`: spaces are kept.
- `newline`: `\n` makes a line.
- `no-wrap`: a long text does not wrap by itself.
- `owners`: a text asked in an actor, a system or a scene shows.
- `leaves`: a text leaves with its owner, and takes no place.
- `sleeps`: the text of a sleeping owner is not there and takes no place; the owner woken, it is there again.
- `pool`: the text of an owner given back to its pool is not there; acquired again, it is there once.
- `modal`: a modal scene over the page changes nothing.
- `viewports`: two viewports, then only the second one, change nothing.
- `click`: a click on a text reaches what is under it. This case reads no pixel: the page compares what is hit at that point with and without the text.

## Clock suite {#clock}

A package of animated pictures runs this suite, with the renderer of its choice. It checks on the pixels that a clip follows the game time, [`engine.timeScale`](/api/core). Make a test app like that of the drawing suite, in its own folder, with no `under.ts` and no `cover.ts`. Its config brings two modules, that of the renderer and that of the package of pictures: `modules: [renderer(), sprite()]`, where `renderer` implements `visual` and `sprite` is the default export of `@gwenjs/sprite/module`. In `src/scenes/main.ts`, the content of the main scene is `clockPage(play)`: `clockPage` comes from `@gwenjs/plugin-conformance/clock-page`, and `play` is your sprite function.

The page calls `play(sheet, "run")` in the factory of an actor. The sheet has an `image` (a PNG data url, one plain colour a cell), `frame`, `columns`, `pixelated`, the width `w` and `clips.run`, with its `frames` and its `fps`. The page despawns the actor after its case: its picture must go with it.

The test expects `[]` from `checkClock(page, { density })`, of `@gwenjs/plugin-conformance/clock`, at density 1 and 2. The viewport is `DRAWING_VIEWPORT`, of the same entry, and `deviceScaleFactor` is the density. A case that is not over after 30 s gives a finding such as `the case "speed-1" never ends`. Playwright also stops a test after 30 s by default, so give this test a longer limit, on its first line: `test.setTimeout(90_000);`.

For each case the page sets the speed, creates a new actor, counts game time, then stops it. No case waits for a number of seconds, so a slow CI gets the same answer for a clip that follows the game time. A clip on the wall clock goes on until the screenshot: at speed 0, it may by chance be back on the first cell. The check reads the cell by its colour, wherever it is drawn, in the pixels that differ from the page before any case. A cell is seen from a quarter of the pixels of the sprite. Each finding has the code `CONFORMANCE:DRAWING` and names a case. One with no case name says why the page was not read.

- `speed-1`: at speed 1, the clip shows the cell of its game time, after it started again.
- `speed-half`: at speed 0.5, the clip plays half as fast.
- `speed-0`: at speed 0, the clip stays on its first cell.

A renderer repository that runs this suite also installs the package of pictures and `@gwenjs/cli`, the way the [drawing suite](#drawing) installs the CLI. The job adds `--publish https://github.com/gwenjs/sprite`: `--publish` may be given more than once, so this one goes beside that of the CLI. It installs both with `--cmd "pnpm add -D @gwenjs/cli @gwenjs/sprite"`, in its throw-away copy of the repository. Never commit that change.

## Backdrop suite {#backdrop}

A renderer of `#gwen/backdrop` runs this suite. `checkBackdrop` compares its screenshots with what the data of each step says.

Make a test app like that of the drawing suite, in its own folder, with no `under.ts` and no `cover.ts`. Its config brings the modules that implement `backdrop` and `visual`. In `src/scenes/main.ts`, the content of the main scene is `backdropPage(backdrop, visual)`: `backdrop` is `import * as backdrop from "#gwen/backdrop"`, `visual` is `import * as visual from "#gwen/visual"`, and `backdropPage` comes from `@gwenjs/plugin-conformance/backdrop-page`. Both are required: a step that uses a missing `visual` gets its error as finding.

In the page, `globalThis.__gwenBackdrop(name)` shows one step: `map-0.75`, `map-1`, `map-1.5`, `map-2`, `gap-1.5`, `gap-3.7`, `gap-0.9`, `turn-1`, `turn-1.5`, `parallax-1`, `parallax-2`, `parallax-world-1`, `parallax-world-2`, `parallax-aligned`, `scenery-one`, `scenery-x-before`, `scenery-x-after`, `scenery-y-before`, `scenery-y-after`, `scenery-both-before`, `scenery-both-after`, `big-first`, `big-last`, `order-front`, `order-same`, `order-style`, `early-set`, `split-early`, `split-late`, `wrong-side`, `wrong-length`, `wrong-number`, `wrong-above`, `wrong-picture`, `owner-left`, `owner-asleep`, `owner-pooled`, `owner-moved` or `owner-scene`. A `scenery-*` step draws a picture with `useScenery`, an `order-*` or `owner-*` step draws both kinds, `early-set` a picture, and each other step a map of tiles with `useTiles`, all with hard pixels. A step writes its camera at each step of the game. The number that ends a `map-*`, `gap-*`, `turn-*` or `parallax-*` name is its zoom. The camera of a `map-*` step is at a whole place. On `gap-*` and `turn-*` it is off whole device pixels. Only the maps of the `map-*` steps have holes. `turn-1` turns the camera by 30 degrees and `turn-1.5` by 50, in `worldTransform.rotation.z`. The page answers `true` once the camera has been through two steps and a frame is drawn, and `false` for another name. It also answers `false` when the scene leaves before those two steps. It does not wait for the picture of the map. On a page in development, a `wrong-*` step makes no map and answers `"development"`. An `order-*` step puts maps and a picture of the scenery, some with `front`, `order`, `opacity` or `visible`; `order-front`, `order-style`, `split-early` and `split-late` add looks of `#gwen/visual`. After `order-style`, `__gwenBackdrop(name, 1)` gives `set` to its backdrops. After `early-set` and `split-late`, `__gwenBackdrop(name, 1)` is asked too: the first for a second screenshot, the other to give the game two viewports. The next step gives the game its viewports back. After `globalThis.__gwenBackdrop(name)` shows an `owner-*` step, `__gwenBackdrop(name, 1)`, then `(name, 2)`, changes the owner of what is on the screen.

The test expects `[]` from `checkBackdrop(page, { density })`, of `@gwenjs/plugin-conformance/backdrop`, at density 1 and 2. The viewport is `DRAWING_VIEWPORT`, of the same entry, and `deviceScaleFactor` is the density. Give the page a black background, and give this test a longer limit: `test.setTimeout(90_000);`. The step `early-set` asks for `backdrop-late.png`: `checkBackdrop` holds it itself, then serves a picture of its own, so the test holds nothing. For that, its target is a `BackdropTarget`: `evaluate`, `screenshot`, `route` and `unroute`. A `Page` of Playwright is one, with no cast. Run it in Chromium and in WebKit.

The check takes a screenshot of a step again until its picture shows, 5 s at most, 1 s once a step has shown nothing. An `order-*`, `early-set`, `split-*`, `wrong-*` or `owner-*` step is taken again until each pixel it reads is right: 5 s at most for its first screenshot, and for the one of `early-set` once its picture is served, and 1 s for the other next ones, 1 s for all once a step was not right. Each finding has the code `CONFORMANCE:DRAWING`. It names a case and a step, and gives the first wrong pixel, or says `no picture shows`. When nothing shows on the first step it plays, the check stops there, but the first screenshot of `early-set` is to show nothing. Before it, the check waits for the page to ask for `backdrop-late.png`, as long as for a first screenshot: a page that does not gets a finding. A finding with no case says why the page was not read. A channel of a pixel may differ by 24 of 255.

A renderer that throws, at the call or later, or that gives an error on `engine.errors`, gets one finding for the step, with the message of the error. The check goes on. A warning gives none. After a `fatal` error the game is stopped: the next step is never ready, and the check ends there.

`checkBackdrop(page, { density, only })` plays some kinds of steps only. `only` is a list of kinds, the first word of a step name: `map`, `gap`, `turn`, `parallax`, `scenery`, `big`, `order`, `early`, `split`, `wrong` or `owner`. The steps are played in their own order, and each one once. An empty list, or a name that is no kind, is a finding, and the page is not asked. `only` is for the repair of a renderer. The test of a renderer gives no `only`, so that it plays all the steps.

- `map`: each pixel off a line has the colour of its quarter of a tile, and a hole shows no tile. The edges of the quarters are lines too, and out of the map is as a hole.
- `gap`: inside of the map, each pixel holds the tile of its place. Within one device pixel of the edge of a quarter, it holds one of what touches there, or a mix. The background is a finding, and so are a tile that does not touch this place and a part of a tile that is not at this place. The outer edge of the map is not read.
- `turn`: the map turns with the camera around the centre of the view: for `rotation.z`, as a canvas does with `rotate(-rotation.z)`. A few tiles far from the centre are read first at their turned place, then the gaps as for `gap`. Draw a turned map straight, then turn it in one piece.
- `parallax`: a map with a `parallax` of [0.5, 0] (`parallax-1`, `parallax-2`), of [1, 0.5] (`parallax-world-*`) or of [0.5, 0.5] (`parallax-aligned`, at zoom 1, whose `at` puts it at the centre of the view). It is drawn as by a camera at `camera * parallax`, at any zoom. Read as `gap`.
- `scenery`: a picture of 64 by 32 pixels at zoom 1.3, alone (`scenery-one`) or repeated on `x`, `y` or `both`, with the camera at -10000 (`before`) or 10000 (`after`) on each repeated axis. Inside of it, read as `gap`. Its edge is not read. Out of it, on an axis with no repeat, no pixel holds a colour of the picture.
- `big`: a map of 200 by 50 tiles, with the centre of the view on its top left corner (`big-first`), then on its bottom right one (`big-last`). Read as `gap`.
- `order`: a back backdrop is under every look and a front one over them, whatever their `order` (`order-front`). On one side, the higher `order` is in front, then the one created last (`order-same`). `opacity` and `visible` show, and `set` changes them and `order` (`order-style`).
- `early`: several `set` of `at` on a picture that is not loaded (`early-set`). Nothing is drawn, then the picture shows at the last `at`.
- `split`: two viewports side by side, made before a map is drawn (`split-early`) or once it is on the screen (`split-late`). The map shows where a box of `useBox` does: in each view, with its camera, cut at its side.
- `wrong`: wrong maps beside a right one, drawn as the production column of [A wrong map](/api/backdrop#a-wrong-map) says, with no error: a wrong side (`wrong-side`), a wrong length (`wrong-length`), a number that is negative or not whole (`wrong-number`) or above the picture (`wrong-above`), and a picture with a part of a tile (`wrong-picture`). On a page in development, one finding says it for the five: run the suite on a built game (`gwen build`, then `gwen preview`). The suite does not check a wrong map in development, where it throws at the call, or is told once on `engine.errors` for each map. The author of a renderer writes that test: [`getTileGridFault`](/api/renderer-core#rules-of-a-backdrop) of `@gwenjs/renderer-core` does the work.
- `owner`: a map and a scenery of one owner. They leave with their actor (`owner-left`) and with their scene (`owner-scene`, where `replace` enters the current scene again). They are hidden while their owner sleeps and back when it wakes (`owner-asleep`), hidden while it waits in its pool and back when it is used again (`owner-pooled`), and they do not move with their actor (`owner-moved`). In `owner-left`, `owner-asleep` and `owner-pooled`, a map of the page stays. A hidden backdrop leaves the background, as read at the top left corner of the screen.

## Errors {#errors}

Every finding has a code with the prefix `CONFORMANCE`. Each code has a cause and a fix in the [errors reference](/api/errors). This table maps each check to its codes.

| Check | Codes |
|-------|-------|
| `exports` | [`CONFORMANCE:EXPORTS_INVALID`](/api/errors#conformance-exports-invalid) |
| `snapshot-values`, `snapshot-types` | [`CONFORMANCE:SNAPSHOT_MISMATCH`](/api/errors#conformance-snapshot-mismatch), [`CONFORMANCE:PRIVATE_EXPORT`](/api/errors#conformance-private-export) |
| `publint` | [`CONFORMANCE:PUBLINT`](/api/errors#conformance-publint) |
| `attw` | [`CONFORMANCE:ATTW`](/api/errors#conformance-attw) |
| `readme` | [`CONFORMANCE:README_EXPORT_MISSING`](/api/errors#conformance-readme-export-missing) |
| `imports` | [`CONFORMANCE:IMPORT_DEEP`](/api/errors#conformance-import-deep), [`CONFORMANCE:IMPORT_FORBIDDEN_ENTRY`](/api/errors#conformance-import-forbidden-entry), [`CONFORMANCE:IMPORT_FOREIGN_PLUGIN`](/api/errors#conformance-import-foreign-plugin), [`CONFORMANCE:IMPORT_INTERNAL`](/api/errors#conformance-import-internal), [`CONFORMANCE:IMPORT_NOT_PUBLIC`](/api/errors#conformance-import-not-public), [`CONFORMANCE:IMPORT_UNDECLARED`](/api/errors#conformance-import-undeclared), [`CONFORMANCE:EXTENSION_ENTRY`](/api/errors#conformance-extension-entry) |
| `augment` | [`CONFORMANCE:AUGMENT_TARGET`](/api/errors#conformance-augment-target) |
| `hooks`, `R11` | [`CONFORMANCE:HOOK_DYNAMIC_NAME`](/api/errors#conformance-hook-dynamic-name), [`CONFORMANCE:HOOK_FOREIGN_NAMESPACE`](/api/errors#conformance-hook-foreign-namespace), [`CONFORMANCE:HOOK_NAMESPACE_INVALID`](/api/errors#conformance-hook-namespace-invalid), [`CONFORMANCE:HOOK_RESERVED`](/api/errors#conformance-hook-reserved), [`CONFORMANCE:HOOK_UNDECLARED`](/api/errors#conformance-hook-undeclared) |
| `error-prefix` | [`CONFORMANCE:ERROR_PREFIX_FOREIGN`](/api/errors#conformance-error-prefix-foreign), [`CONFORMANCE:ERROR_PREFIX_INVALID`](/api/errors#conformance-error-prefix-invalid) |
| `test-mocks` | [`CONFORMANCE:TEST_MOCKS_FRAMEWORK`](/api/errors#conformance-test-mocks-framework) |
| `peers` | [`CONFORMANCE:PEER_RANGE`](/api/errors#conformance-peer-range), [`CONFORMANCE:PEER_UNUSED`](/api/errors#conformance-peer-unused), [`CONFORMANCE:DEV_PIN`](/api/errors#conformance-dev-pin), [`CONFORMANCE:EXTENSION_PEER`](/api/errors#conformance-extension-peer) |
| `side-effects` | [`CONFORMANCE:SIDE_EFFECTS`](/api/errors#conformance-side-effects) |
| `module-types` | [`CONFORMANCE:MODULE_TYPES`](/api/errors#conformance-module-types) |
| `kit-entries` | [`CONFORMANCE:KIT_ENTRY`](/api/errors#conformance-kit-entry), [`CONFORMANCE:IMPORT_UNDECLARED`](/api/errors#conformance-import-undeclared) |
| `kit-names` | [`CONFORMANCE:KIT_NAME`](/api/errors#conformance-kit-name) |
| `compiled` | [`CONFORMANCE:NOT_COMPILED`](/api/errors#conformance-not-compiled) |
| `free-names` | [`CONFORMANCE:FREE_NAME`](/api/errors#conformance-free-name) |
| `manifest`, `RD1` | [`CONFORMANCE:MANIFEST`](/api/errors#conformance-manifest), [`CONFORMANCE:EXTENSION_OFFICIAL`](/api/errors#conformance-extension-official), [`CONFORMANCE:BASE_NOT_EXTENSIBLE`](/api/errors#conformance-base-not-extensible) |
| `lockfile` | [`CONFORMANCE:LOCKFILE_DRIFT`](/api/errors#conformance-lockfile-drift) |
| `checkDrawing`, `checkHud`, `checkClock`, `checkBackdrop` | [`CONFORMANCE:DRAWING`](/api/errors#conformance-drawing) |
| `lockfile` (no lockfile, a `lockfileVersion` other than 9.0, a ref that does not resolve), a bad `profile` from a JS caller, a bad runtime spec | [`CONFORMANCE:INVALID_SPEC`](/api/errors#conformance-invalid-spec) |
| `R1` | [`CONFORMANCE:RUNTIME_SHAPE`](/api/errors#conformance-runtime-shape) |
| `R2`, `R10`, `RX6` | [`CONFORMANCE:RUNTIME_REQUIRES`](/api/errors#conformance-runtime-requires) |
| `R3` | [`CONFORMANCE:RUNTIME_PROVIDES`](/api/errors#conformance-runtime-provides) |
| `R4` | [`CONFORMANCE:RUNTIME_FRAME_EVENT`](/api/errors#conformance-runtime-frame-event), [`CONFORMANCE:RUNTIME_DEV_WARNING`](/api/errors#conformance-runtime-dev-warning), [`CONFORMANCE:RUNTIME_PER_ENTITY_PATH`](/api/errors#conformance-runtime-per-entity-path) |
| `R5` | [`CONFORMANCE:RUNTIME_REMOVE_LEAK`](/api/errors#conformance-runtime-remove-leak) |
| `R6` | [`CONFORMANCE:RUNTIME_REENTRY`](/api/errors#conformance-runtime-reentry) |
| `R7` | [`CONFORMANCE:RUNTIME_TWO_ENGINES`](/api/errors#conformance-runtime-two-engines) |
| `R8` | [`CONFORMANCE:RUNTIME_TEARDOWN`](/api/errors#conformance-runtime-teardown) |
| `R9` | [`CONFORMANCE:RUNTIME_OPTIONS`](/api/errors#conformance-runtime-options) |
| `R10` | [`CONFORMANCE:RUNTIME_MODULE`](/api/errors#conformance-runtime-module) |
| `RX1-RX5` | [`CONFORMANCE:RUNTIME_EXTENSION`](/api/errors#conformance-runtime-extension) |
| `RB1` | [`CONFORMANCE:RUNTIME_EXTENSION_API`](/api/errors#conformance-runtime-extension-api) |
| `R12` | [`CONFORMANCE:RUNTIME_COMPOSABLE_CONTEXT`](/api/errors#conformance-runtime-composable-context) |

## Troubleshooting {#troubleshooting}

### No live stack tarballs

The job stops with `no green push run of ci.yml on <ref> in gwenjs/gwen`, or with `run <id> has no live stack-tarballs: it is kept 7 days, rerun ci.yml on <ref>`. The stack comes from the latest green push run of `ci.yml` among the last 60 commits of `gwen-ref`, and the artifact of that run is kept for seven days. Rerun `ci.yml` on that ref of gwenjs/gwen.

The job can also stop with `old answer of GitHub: no push run of ci.yml for <sha>`. GitHub shows a check for that commit but no run, after three tries. The job never skips such a commit. Rerun the job.

### The lockfile drifts

After you add the devDependency, the job can report `CONFORMANCE:LOCKFILE_DRIFT`. A stack install must move only `@gwenjs` packages. Commit the updated `pnpm-lock.yaml`, and review the third-party change.

### A name is not in the README

The `readme` check wants every name of `public-api.snap.json` in `README.md` as a whole identifier. After `gwen-conformance check --write`, add the new names to the README.

### An import of app or vite in src

`@gwenjs/app` and `@gwenjs/vite` are forbidden in `src`. Only a test file may import their root, to run a real build, and only when `devDependencies` lists the package.
