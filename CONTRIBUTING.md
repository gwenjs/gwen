# Contributing

## Setup

This repository uses pnpm.

```sh
pnpm install
```

TypeScript packages typecheck against built declarations. Build them before typecheck and tests:

```sh
pnpm build:ts
```

## Workflow

Open pull requests against `v1-alpha`. Do not open them against `main`.

Use a [Conventional Commit](https://www.conventionalcommits.org/) subject. Do not add `Co-authored-by`, `Generated-by`, or any other AI or tool trailer.

Do not commit `docs/superpowers/`. Specs and plans stay local.

Report security issues privately. See [SECURITY.md](SECURITY.md).

This project follows the Contributor Covenant. See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Where official plugins live

1. The monorepo gwenjs/gwen holds the FRAMEWORK: core, kit, schema, math, app, vite,
   renderer-core, camera-core, physics-core, physics2d, physics3d (the first eleven are the
   release-please manifest; its linked group is core, kit, schema, math, physics2d, physics3d,
   renderer-core, camera-core, physics-core, versioned on CORE_RANGE), physics3d-fracture,
   and the dev tool plugin-conformance. docs-check is private and is not listed.
2. Every official runtime plugin lives in its OWN repository under the gwenjs organisation,
   one package per repository: input, renderer-html, camera2D (@gwenjs/camera2d),
   camera3D (@gwenjs/camera3d), renderer-three (#230), assets (#118), audio (#87),
   inspector (#94) and sprite. gwenjs/platformer-2d is a kit, not a plugin (rule 7e).
   Each new plugin repository is created by its scaffold pull request
   (`gh repo create gwenjs/<name> --public`, lowercase; first version 0.1.0). Community
   plugins follow the same shape; the registry `type` field is the only difference, plus rule 7 for a plugin layered on another plugin.
   gwenjs/renderer-webgl was archived on 2026-10-20; the first GPU renderer is
   @gwenjs/renderer-three (#230).
3. A plugin depends only on public contracts: @gwenjs/schema, @gwenjs/kit, the public API of
   @gwenjs/core, and the public roots of renderer-core / camera-core / math / physics-core.
   It declares each of them it imports under peerDependencies on that package's framework
   range (CORE_RANGE for the linked group; FRAMEWORK_RANGES in @gwenjs/schema), never under
   dependencies; devDependencies pin the exact version used by its tests. It never imports
   another plugin package (assets included), any */internal entry, or a path that is not a
   public entry of a package (dist/ included). It never imports @gwenjs/physics2d,
   @gwenjs/physics3d or @gwenjs/physics3d-fracture, and it never imports @gwenjs/app or
   @gwenjs/vite from src: only a test file may import the root of @gwenjs/app or
   @gwenjs/vite, to run a real build, when it is declared in devDependencies.
   @gwenjs/core/node, @gwenjs/core/testing and @gwenjs/renderer-core/testing are entries for
   tests only. Cross-plugin interaction goes through schema contract services and hooks
   (provides / requires / requires.optional); the only exception is rule 7, and rule 7e for kits.
4. A plugin repository ships: exports "." and "./module", a static src/augment.ts on
   @gwenjs/schema, "license": "MPL-2.0" + LICENSE + README.md, oxlint.json, release-please
   (release-type node, package "."), CI (lint, format:check, typecheck, test, build) on every
   pull_request, the `conformance` job that calls
   gwenjs/gwen/.github/workflows/plugin-conformance.yml@v1-alpha (a full commit SHA of
   gwenjs/gwen is accepted; the job is a required status), a
   tests/plugin.conformance.test.ts using @gwenjs/plugin-conformance/vitest, no @gwenjs/*
   alias and no mocked @gwenjs/* module, "gwen": { "type": "plugin" } (+ "hookNamespace" when it has hooks) in
   package.json, public-api.snap.json at the repository root, and its own VitePress docs
   deployed to `gwenjs.github.io/<repo>/`. The checks, the profiles and the job inputs are
   described in docs/kit/plugin-conformance.md.
5. Version tracking: the registry entry's compatibility.gwen equals the published
   peerDependencies["@gwenjs/core"] (checked by `pnpm validate` in gwenjs/modules). Until
   the core line is published, the stack harness (scripts/stack) installs a plugin against
   the framework tarballs of a green gwen run, served by a throw-away Verdaccio registry
   and stamped
   `1.0.0-integration.<UTC yyyymmddHHMMSS>.g<sha7>`.
   A plugin repository's CI (the `conformance` job of rule 4) runs that harness on every pull
   request, and the `stack-all` workflow of this repository runs every official plugin together.
   camera-core is not listed in the registry: the build installs it from the framework
   provider table before the first plugin whose declaration requires it.
6. An official plugin that adds an error namespace or is installed with `gwen add` gets
   `docs/api/<plugin>.md` and its FR twin `docs/fr/api/<plugin>.md` when its scaffold pull
   request lands; that page links to the plugin's own docs, and the plugin's reference
   lives in its repository. The first four plugins (input, renderer-html, camera2D,
   camera3D) have no pointer page yet; their reference lives in their own repositories until
   a docs row adds theirs.
   The error-code namespace table in docs/api/errors.md reserves the plugin's prefix with
   the plugin's docsBase (`https://gwenjs.github.io/<repo>`); the per-code anchors live in the
   plugin repository's docs. docs/fr/api/errors.md is the FR twin of that page: a namespace
   row is added to both.
7. Plugins layered on plugins (extension model).
   - a. A BASE is a plugin package that exports "./extension". That entry is its extension surface:
     the extension API version, the base plugin's name, the extension service type, the hook map,
     the types and component definitions it allows others to use. Nothing else of the base is an
     extension point.
   - b. An EXTENSION is a plugin package that requires a base plugin by name. It:
     - lists the base package in package.json "gwen": { "extends": [...] };
     - declares the base in peerDependencies with a semver range (not "*", "latest", "x",
       a workspace:, file: or link: spec) and pins the exact tested version in devDependencies;
       never in dependencies;
     - imports only `"<base>/extension"` (never the base root, "./module", "./internal",
       "./testing", dist/ or src/ paths);
     - names the base in requires.plugins with the object form
       `{ name: <base plugin name>, extensionApi: { major, minor } }` written as literals;
     - reads the base only through its extension service, listens to its hooks, registers into its
       registries, and reads (or writes, where documented) its declared components;
     - emits only hooks of its own hookNamespace, provides only its own service keys, never
       re-declares a key or hook of the base.
   - c. An OFFICIAL plugin (an @gwenjs/* package that is not a framework package) is never an
     extension of another package: its "gwen.extends" is absent and its requires.plugins names only
     plugins of its own package, or framework plugins (the bootstrap's fixed plugins and the
     FRAMEWORK_PROVIDERS.plugins rows, e.g. "camera-core"). Cross-package needs use
     requires.services / requires.optional on schema contracts, or public per-engine verbs of a
     framework package.
   - d. An extension may itself be a base (extension of an extension), under the same rules.
   - e. A KIT is a package with `"gwen": { "type": "kit" }`. It sits above the plugins and imports
     official plugins by their public entries only. Each one is a peer, and each one that has a
     module is in `modules()` of the module of the kit. Every shared name starts with the prefix of
     the kit. No plugin and no framework package imports a kit. The tools of the framework are not
     kits: @gwenjs/kit and @gwenjs/plugin-conformance are `"tooling"`.

   The guide docs/kit/extending-a-plugin.md explains this rule with a tested example.

## Quality gate

These commands must pass before a change is ready:

```sh
pnpm format
pnpm lint
pnpm typecheck
pnpm test
```

The pre-push hook (`scripts/pre-push-select.mjs`) runs hygiene, `pnpm format:check`, `pnpm lint` and `pnpm typecheck` on every push, then the package tests the diff can affect, following the pnpm package graph. Checks that read files outside their package (for example `pnpm docs:check`) run in CI only. A change to a root config file or to `.husky/` runs the full `pnpm test`. `PRE_PUSH_FULL=1 git push` forces the full suite, and `PRE_PUSH_DRY_RUN=1 sh .husky/pre-push` prints the plan. `git config gwen.prePushLight true` makes the hook of your clone lighter when the push changes code: it leaves the package tests of the dependents, the bundle test and the examples to the CI of the pull request, which does not run on a draft. On a branch stacked on another one, set `HYGIENE_BASE` to the parent branch. The wasm suites stay in the hook. `git config --unset gwen.prePushLight` undoes it. CI runs everything and is the judge.
