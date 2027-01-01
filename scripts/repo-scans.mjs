// The test files that read outside their package and its workspace dependencies.
// `ts-plan` selects packages by the diff, so these run on each code change, whatever changed.
// Usage: node scripts/repo-scans.mjs [root list.json]
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** @type {readonly (readonly string[])[]} A test file, then what it reads. */
export const SCANS = [
  ["packages/app/tests/app-layout.test.ts", "architecture/baseline.json"],
  ["packages/app/tests/augmentation-fixture.test.ts", "packages/vite/src/**"],
  ["packages/app/tests/config-layering.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/app/tests/default-modules-docs.test.ts", "docs/api/app.md", "docs/fr/api/app.md", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/app/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/app/tests/kit-type.test.ts", "packages/kit/package.json", "packages/plugin-conformance/package.json"],
  ["packages/app/tests/node-fallback-docs.test.ts", "docs/kit/custom-module.md", "docs/fr/kit/custom-module.md"],
  ["packages/app/tests/node-fallback-load.test.ts", "packages/vite/tests/fixtures/one-loader/register.mjs"],
  ["packages/app/tests/node-fallback.test.ts", "packages/vite/tests/fixtures/one-loader/register.mjs"],
  ["packages/app/tests/screen-rate-docs.test.ts", "docs/api/app.md", "docs/fr/api/app.md", "docs/essentials/engine.md", "docs/fr/essentials/engine.md"],
  ["packages/camera-core/tests/bundle-externals.test.ts", "packages/*/src/**"],
  ["packages/camera-core/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/core/tests/actor/define-prefab.test.ts", "docs/api/core.md", "docs/fr/api/core.md", "packages/plugin-conformance/src/**"],
  ["packages/core/tests/actor/spawn-args-schema.test.ts", "packages/*/src/**"],
  ["packages/core/tests/api-surface.test.ts", "packages/physics2d/public-api.snap.json", "packages/physics3d/public-api.snap.json"],
  ["packages/core/tests/bridge/wasm-surface-docs.test.ts", "docs/api/core-bridge.md", "docs/fr/api/core-bridge.md"],
  ["packages/core/tests/composable-surface.test.ts", "packages/{app,plugin-conformance,vite}/src/**"],
  ["packages/core/tests/determinism-scan.test.ts", "packages/*/src/**"],
  ["packages/core/tests/engine-config-removed.test.ts", "docs/essentials/engine.md", "docs/fr/essentials/engine.md", "packages/plugin-conformance/src/**"],
  ["packages/core/tests/engine/as-full-engine-public.test.ts", "CLAUDE.md", "docs/kit/overview.md", "docs/fr/kit/overview.md"],
  ["packages/core/tests/engine/chunk-plan-layout.test.ts", "architecture/baseline.json"],
  ["packages/core/tests/engine/chunk-query-layer.test.ts", "architecture/baseline.json"],
  ["packages/core/tests/engine/entity-entry-size.test.ts", "architecture/baseline.json"],
  ["packages/core/tests/engine/wasm-module-bytes-layout.test.ts", "architecture/baseline.json"],
  ["packages/core/tests/entries/dev-install.test.ts", "architecture/map.json"],
  ["packages/core/tests/entries/layer-seams.test.ts", "architecture/baseline.json"],
  ["packages/core/tests/entries/no-internal-importer.test.ts", "packages/*/tests/**", "packages/*/bench/**"],
  ["packages/core/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/core/tests/errors-truth.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/core/tests/errors/outer-name.test.ts", "docs/kit/custom-plugin.md", "docs/fr/kit/custom-plugin.md"],
  ["packages/core/tests/hmr/old-scene-path-removed.test.ts", "packages/vite/src/**"],
  ["packages/core/tests/hooks/declared-hooks-fired.test.ts", "packages/{camera-core,renderer-core}/src/**"],
  ["packages/core/tests/hooks/report-rejected-hook-public.test.ts", "docs/kit/custom-plugin.md", "docs/fr/kit/custom-plugin.md", "packages/plugin-conformance/src/**"],
  ["packages/core/tests/scene/bridge-deleted.test.ts", "packages/**", "examples/**", "architecture/**", "docs/**"],
  ["packages/core/tests/system/system-throws-docs.test.ts", "docs/essentials/systems.md", "docs/fr/essentials/systems.md"],
  ["packages/core/tests/testing/frame-loop-scene-errors.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/core/tests/threading-guard.test.ts", "packages/**", "examples/**", "architecture/**", "docs/**"],
  ["packages/core/tests/zones/use-zones-docs.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/core/tests/zones/zone-codes.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/core/tests/zones/zone-layer.test.ts", "architecture/map.json"],
  ["packages/integration/tests/inrepo-module-values.test.ts", "examples/hello-3d/**", "examples/platformer-2d/**"],
  ["packages/integration/tests/kit-guide-example.test.ts", "docs/kit/custom-module.md"],
  ["packages/integration/tests/screen-rate.test.ts", "examples/platformer-2d/**"],
  ["packages/kit/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md", "packages/core/src/errors.ts"],
  ["packages/kit/tests/feature-docs.test.ts", "docs/api/kit.md", "docs/fr/api/kit.md"],
  ["packages/kit/tests/flags-types.test.ts", "packages/math/src/**"],
  ["packages/kit/tests/optional-package-type.test.ts", "packages/math/src/**"],
  ["packages/math/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/physics-core/tests/body-lifecycle-single-source.test.ts", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/physics-core/tests/collision-groups-bundle.test.ts", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/physics-core/tests/composable-single-source.test.ts", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/physics-core/tests/contact-helpers-single-source.test.ts", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/physics-core/tests/disabled-bodies-single-source.test.ts", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/physics-core/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/physics-core/tests/exports-sensor.test.ts", "docs/api/physics-core.md", "docs/fr/api/physics-core.md"],
  ["packages/physics-core/tests/meets-bundle.test.ts", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/physics-core/tests/ownership-single-guard.test.ts", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/physics2d/tests/collision-event-limit.test.ts", "crates/gwen-core/src/physics2d/events.rs", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/physics2d/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/physics2d/tests/module-surface.test.ts", "packages/physics3d/package.json"],
  ["packages/physics3d/tests/body-velocity-layout.test.ts", "architecture/baseline.json"],
  ["packages/physics3d/tests/bvh-prebake-output.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md", "docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"],
  ["packages/physics3d/tests/collider-wasm-layout.test.ts", "architecture/baseline.json"],
  ["packages/physics3d/tests/contact-seams.test.ts", "packages/physics2d/src/**"],
  ["packages/physics3d/tests/docs-collider-group.test.ts", "docs/api/physics3d.md", "docs/fr/api/physics3d.md", "docs/physics/physics3d-composables.md", "docs/fr/physics/physics3d-composables.md"],
  ["packages/physics3d/tests/docs-path-waypoint.test.ts", "docs/api/physics3d.md", "docs/fr/api/physics3d.md"],
  ["packages/physics3d/tests/docs-query-groups-only.test.ts", "docs/api/physics2d.md", "docs/fr/api/physics2d.md", "docs/api/physics3d.md", "docs/fr/api/physics3d.md"],
  ["packages/physics3d/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/physics3d/tests/fake-table-alignment.test.ts", "architecture/baseline.json"],
  ["packages/physics3d/tests/real-path.test.ts", "architecture/baseline.json"],
  ["packages/plugin-conformance/tests/composable-surface.test.ts", "docs/kit/custom-plugin.md", "docs/fr/kit/custom-plugin.md"],
  ["packages/plugin-conformance/tests/docs-conformance.test.ts", "docs/kit/plugin-conformance.md", "docs/fr/kit/plugin-conformance.md", "CONTRIBUTING.md", "packages/*/package.json"],
  ["packages/plugin-conformance/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/plugin-conformance/tests/kit-ready.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/plugin-conformance/tests/packages/physics3d-fracture/public-api.test.ts", "packages/physics3d-fracture/**"],
  ["packages/renderer-core/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md", "docs/rendering/screen.md", "docs/fr/rendering/screen.md"],
  ["packages/schema/tests/deps-graph.test.ts", "packages/**"],
  ["packages/schema/tests/camera-switch-hook.test.ts", "packages/*/src/**"],
  ["packages/schema/tests/dev-gate-scan.test.ts", "packages/*/src/**", "packages/*/vitest*.config.ts"],
  ["packages/schema/tests/error-namespaces.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/schema/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/schema/tests/framework-ranges.test.ts", "release-please-config.json", ".release-please-manifest.json"],
  ["packages/schema/tests/introspection.test.ts", "docs/api/schema.md", "docs/fr/api/schema.md", "packages/core/errors.table.json"],
  ["packages/schema/tests/no-raw-throw.test.ts", "packages/**", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/schema/tests/plugin-engine-migration.test.ts", "docs/api/schema.md", "docs/fr/api/schema.md"],
  ["packages/schema/tests/plugin-engine-source.test.ts", "packages/core/src/**"],
  ["packages/schema/tests/query-types-migration.test.ts", "docs/api/schema.md", "docs/fr/api/schema.md"],
  ["packages/schema/tests/removed-exports.test.ts", "packages/**"],
  ["packages/schema/tests/wasm-surface-source.test.ts", "packages/core/src/**"],
  ["packages/vite/tests/definer-page.test.ts", "docs/kit/define-functions.md", "docs/fr/kit/define-functions.md"],
  ["packages/vite/tests/dev-strip-memory-view.test.ts", "packages/core/src/**", "packages/physics2d/src/**", "packages/schema/src/**"],
  ["packages/vite/tests/dev-strip.test.ts", "packages/*/package.json", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/vite/tests/errors-table.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/vite/tests/features/actor-place-3d-flag.test.ts", "packages/physics-core/src/plugin.ts", "packages/physics2d/src/composables/use-dynamic-body.ts", "packages/physics3d/src/composables/use-dynamic-body.ts"],
  ["packages/vite/tests/features/method-rule-camera.test.ts", "packages/{app,camera-core,core,kit,math,renderer-core,schema}/src/**"],
  ["packages/vite/tests/features/method-rule-docs.test.ts", "docs/advanced/build-flags.md", "docs/api/kit.md", "docs/fr/advanced/build-flags.md", "docs/fr/api/kit.md"],
  ["packages/vite/tests/features/notes-docs.test.ts", "docs/advanced/build-flags.md", "docs/api/kit.md", "docs/fr/advanced/build-flags.md", "docs/fr/api/kit.md"],
  ["packages/vite/tests/hot-path/hint.test.ts", "examples/**", "docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md", "docs/advanced/performance.md", "docs/fr/advanced/performance.md", "docs/api/vite.md", "docs/fr/api/vite.md"],
  ["packages/vite/tests/hot-path/hoist-allow-list-layout.test.ts", "architecture/baseline.json", "docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"],
  ["packages/vite/tests/hot-path/hoist-calls.test.ts", "docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"],
  ["packages/vite/tests/neighbour-guide-vitest.test.ts", "docs/kit/leaving-core.md"],
  ["packages/vite/tests/no-scene-router.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md", "docs/api/vite.md", "docs/fr/api/vite.md"],
  ["packages/vite/tests/not-compiled-build.test.ts", "docs/kit/publish-a-kit.md", "docs/fr/kit/publish-a-kit.md", "packages/integration/tests/fixtures/publish-kit-frozen/**"],
  ["packages/vite/tests/not-compiled-dev.test.ts", "packages/integration/tests/fixtures/publish-kit-frozen/**"],
  ["packages/vite/tests/optimizer-config-docs.test.ts", "docs/advanced/build-pipeline.md", "docs/advanced/performance.md", "docs/advanced/vite-config.md", "docs/api/app.md", "docs/api/vite.md", "docs/fr/advanced/build-pipeline.md", "docs/fr/advanced/performance.md", "docs/fr/advanced/vite-config.md", "docs/fr/api/app.md", "docs/fr/api/vite.md"],
  ["packages/vite/tests/optimizer-docs.test.ts", "docs/api/vite.md", "docs/fr/api/vite.md", "docs/advanced/performance.md", "docs/fr/advanced/performance.md", "docs/advanced/build-pipeline.md", "docs/fr/advanced/build-pipeline.md"],
  ["packages/vite/tests/physics2d-points.test.ts", "packages/physics2d/package.json", "packages/physics2d/src/**", "packages/physics2d/tsconfig.json", "packages/physics2d/vite.config.ts"],
  ["packages/vite/tests/physics3d-installed-bake.test.ts", "packages/physics3d/package.json", "packages/physics3d/src/**", "packages/physics3d/tsconfig.json", "packages/physics3d/vite.config.ts"],
  ["packages/vite/tests/physics3d-installed-worker.test.ts", "packages/physics3d/package.json", "packages/integration/tests/fixtures/**"],
  ["packages/vite/tests/physics3d-mesh.test.ts", "packages/physics3d/package.json", "packages/physics3d/src/**", "packages/physics3d/tsconfig.json", "packages/physics3d/vite.config.ts"],
  ["packages/vite/tests/prefab-name-docs.test.ts", "docs/**"],
  ["packages/vite/tests/slot-off.test.ts", "docs/api/errors.md", "docs/fr/api/errors.md"],
  ["packages/vite/tests/src-root.test.ts", "docs/advanced/vite-config.md", "docs/api/vite.md", "docs/fr/advanced/vite-config.md", "docs/fr/api/vite.md", "packages/core/src/**"],
  ["packages/vite/tests/transform-pipeline/core-build-no-table.test.ts", "architecture/baseline.json"],
  ["packages/vite/tests/tween-build.test.ts", "examples/hello-3d/**", "packages/integration/tests/fixtures/**", "packages/physics2d/package.json", "packages/physics2d/src/**", "packages/physics3d/package.json", "packages/physics3d/src/**"],
  ["packages/vite/tests/transform-pipeline/fixtures.test.ts", "packages/integration/tests/fixtures/**"],
  ["packages/vite/tests/transform-pipeline/no-regex.test.ts", "packages/physics2d/src/**", "packages/physics3d/src/**"],
  ["packages/vite/tests/transform-pipeline/variant-guard.test.ts", "packages/integration/tests/fixtures/**"],
];

/** @type {readonly (readonly [string, string])[]} A file or a folder (`/` at the end), then why it is not a scan. */
export const EXEMPT = [
  ["packages/docs-check/", "its own job `docs-check` runs it on each code change"],
  ["packages/core/tests/abi-generator.test.ts", "outside it reads only `crates/`, which selects core and its dependents, and `root` paths"],
  ["packages/core/tests/actor/define-actor-layout.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/core/tests/bench-gates-ci.test.ts", "asserts on `bench/` of core and on `root` filter paths; other packages only feed aliases and bench listings"],
  ["packages/core/tests/bridge/bridge-folder.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/core/tests/engine/abi-version-parity.test.ts", "outside it reads only `crates/`, which selects core and its dependents, and `root` paths"],
  ["packages/core/tests/entries/named-entries.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/core/tests/entries/no-internal-entry.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/core/tests/integration-wasm/p3-init-row.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/core/tests/integration-wasm/wasm-export-inventory.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/core/tests/integration-wasm/wasm-export-signature.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/core/tests/scope-engine-files.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/core/tests/types/core-variant.test.ts", "names the repository root only as the compiler `rootDir`"],
  ["packages/core/tests/types/surface-default.test.ts", "names the repository root only as the compiler `rootDir`"],
  ["packages/core/tests/types/tween-provides.test.ts", "names the repository root only as the compiler `rootDir`"],
  ["packages/core/tests/types/use-sequence-steps.test.ts", "names the repository root only as the compiler `rootDir`"],
  ["packages/integration/tests/actor-name.test.ts", "imports the shared vitest aliases, a config"],
  ["packages/integration/tests/camera-clock-feature.test.ts", "climbs to `packages/`, reads only its dependencies"],
  ["packages/integration/tests/camera-sleep-bundle.test.ts", "imports the shared vitest aliases, a config"],
  ["packages/integration/tests/integration-wasm/plugin-shape.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/physics2d/bench/bundle-size.test.ts", "reads only its own built dist"],
  ["packages/physics2d/bench/solver.test.ts", "outside it reads only `crates/`, which selects core and its dependents, and `root` paths"],
  ["packages/physics2d/tests/integration-wasm/docs-facts.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/physics2d/tests/integration-wasm/physics2d-build-bodies.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/physics2d/tests/integration-wasm/sensor-weight-service.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/physics3d/tests/bake-tool-build.test.ts", "outside its package and `packages/vite/package.json`, a dependency, it reads only paths of the `root` filter, which runs every package"],
  ["packages/physics3d/tests/integration-wasm/density-option.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/physics3d/tests/integration-wasm/docs-facts.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/physics3d/tests/integration-wasm/physics3d-build-bodies.test.ts", "real-WASM suite, excluded from the default config: `test:wasm` runs it"],
  ["packages/physics3d/bench/bench-ci.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/physics3d/tests/integration-wasm/sensor-weight-3d-service.test.ts", "docs/api/physics3d.md", "docs/fr/api/physics3d.md", "docs/physics/physics3d-composables.md", "docs/fr/physics/physics3d-composables.md"],
  ["packages/physics3d/tests/integration-wasm/sensor-weight-3d.test.ts", "docs/physics/physics3d-composables.md", "docs/fr/physics/physics3d-composables.md"],
  ["packages/physics3d/tests/typecheck-gate.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/physics3d/tests/types/core-internal-no-3d-export.test.ts", "names the repository root only as the compiler `rootDir`"],
  ["packages/plugin-conformance/tests/extension-static.test.ts", "a path written into a temporary fixture"],
  ["packages/plugin-conformance/tests/framework-entries.test.ts", "climbs to `packages/`, reads only its dependencies"],
  ["packages/plugin-conformance/tests/packages/core/public-api.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/plugin-conformance/tests/packages/kit/public-api.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/plugin-conformance/tests/packages/physics2d/public-api.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/plugin-conformance/tests/packages/physics3d/public-api.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/renderer-core/tests/root-size-bundle.test.ts", "imports the shared vitest aliases, a config"],
  ["packages/renderer-core/tests/use-veil-bundle.test.ts", "imports the shared vitest aliases, a config"],
  ["packages/schema/tests/core-range.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
  ["packages/vite/tests/actor-file.test.ts", "imports the shared vitest aliases, a config"],
  ["packages/vite/tests/bundle-scene-hot.test.ts", "bundle suite, excluded from the default config: `test:bundle` runs it"],
  ["packages/vite/tests/bundle-scene-lean.test.ts", "bundle suite, excluded from the default config: `test:bundle` runs it"],
  ["packages/vite/tests/bundle-size.test.ts", "bundle suite, excluded from the default config: `test:bundle` runs it"],
  ["packages/vite/tests/gwen-debug-option.test.ts", "climbs to `packages/`, reads only its dependencies"],
  ["packages/vite/tests/provider-prebundle.test.ts", "climbs to `packages/`, reads only its dependencies"],
  ["packages/vite/tests/renderer-scenes-flag.test.ts", "imports the shared vitest aliases, a config"],
  ["packages/vite/tests/scene-default.test.ts", "climbs to `packages/`, reads only its dependencies"],
  ["packages/vite/tests/scene-scan-build.test.ts", "climbs to `packages/`, reads only its dependencies"],
  ["packages/vite/tests/self-enter-build.test.ts", "climbs to `packages/`, reads only its dependencies"],
  ["packages/vite/tests/virtual-types.test.ts", "outside it reads only paths of the `root` filter, which runs every package"],
];

/** @type {readonly (readonly [string, string])[]} A listed file the detector cannot see, then why. */
export const KNOWN_LIMITS = [
  ["packages/vite/tests/not-compiled-dev.test.ts", "reads `publish-kit-frozen` through `not-compiled-support.ts`, which the detector does not follow"],
  ["packages/vite/tests/physics3d-installed-bake.test.ts", "reads `packages/physics3d` through `physics3d-installed-app.ts`, which the detector does not follow"],
];

const TOKENS =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|(?<=(?:[=(,:;!&|?{}[]|\breturn)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*|[\w$]+|\S/g;
const CLOSERS = { "(": ")", "[": "]", "{": "}" };

/** Tokens nested by bracket pair: a string, or `{ open, items }`. Comments are dropped. */
function tree(source) {
  const root = { open: "", items: [] };
  const stack = [root];
  for (const [token] of source.matchAll(TOKENS)) {
    const top = stack.at(-1);
    if (token.startsWith("//") || token.startsWith("/*")) continue;
    if (Object.hasOwn(CLOSERS, token)) {
      const group = { open: token, items: [] };
      top.items.push(group);
      stack.push(group);
    } else if (stack.length > 1 && token === CLOSERS[top.open]) stack.pop();
    else top.items.push(token);
  }
  return root.items;
}

function commaSplit(items) {
  const args = [[]];
  for (const item of items) {
    if (item === ",") args.push([]);
    else args.at(-1).push(item);
  }
  return args.filter((arg) => arg.length > 0);
}

const isQuoted = (item) => typeof item === "string" && /^["']/.test(item);
const isTemplate = (item) => typeof item === "string" && item.startsWith("`");
const climbs = (text) => !/\s/.test(text) && /(^|\/)\.\.(\/|$)/.test(text);
const append = (base, text) => posix.join(base, text).replace(/(?<=.)\/$/, "");

/**
 * Repository paths that the test `file` names outside the `allowed` folders: `..` literals,
 * `join`/`resolve`/`dirname`/`new URL` chains and their constants, `@gwenjs/*` imports.
 * @param {string} source @param {string} file @param {readonly string[]} allowed @returns {string[]}
 */
export function escapes(source, file, allowed) {
  const here = posix.dirname(file);
  const home = file.split("/").slice(0, 2).join("/");
  /** @type {Map<string, { path?: string, text?: string }>} */
  const constants = new Map();
  const found = new Set();
  const judge = (path) => {
    if (path === undefined) return;
    if (!allowed.some((dir) => path === dir || path.startsWith(`${dir}/`))) found.add(path);
  };

  const template = (item) => {
    const body = item.slice(1, -1);
    const based = /^\$\{([\w$]+)\}(.*)$/s.exec(body);
    const fixed = (based?.[2] ?? body).split("${")[0];
    if (!based) return climbs(fixed) && !fixed.startsWith("/") ? append(here, fixed) : undefined;
    const base = constants.get(based[1])?.path;
    return base === undefined ? undefined : append(base, fixed);
  };

  const literal = (item) => (isQuoted(item) ? item.slice(1, -1) : constants.get(item)?.text);

  const fold = (args) => {
    let at;
    for (const arg of args) {
      const text = arg.length === 1 ? literal(arg[0]) : undefined;
      if (text === undefined) at = evaluate(arg) ?? at;
      else if (at !== undefined || (climbs(text) && !text.startsWith("/"))) {
        at = append(at ?? here, text);
      }
    }
    return at;
  };

  /** The call `name(group)`: the path it builds, or `undefined`. */
  const call = (name, group) => {
    const args = commaSplit(group.items);
    if (name === "join" || name === "resolve") return fold(args);
    if (name === "URL") return fold(args.toReversed());
    if (name === "cwd") return home;
    const inner = evaluate(group.items);
    if (name !== "dirname") return inner;
    return inner === undefined ? here : posix.dirname(inner);
  };

  /** The first path an expression builds. */
  function evaluate(items) {
    for (const [index, item] of items.entries()) {
      let path;
      if (typeof item !== "string") path = call(items[index - 1], item);
      else if (item === "__dirname") path = here;
      else if (item === "dirname" && items[index - 2] === "meta") path = here;
      else if (isTemplate(item)) path = template(item);
      else if (isQuoted(item)) {
        const text = item.slice(1, -1);
        path = climbs(text) && !text.startsWith("/") ? append(here, text) : undefined;
      } else path = constants.get(item)?.path;
      if (path !== undefined) return path;
    }
    return undefined;
  }

  const walk = (items, used) => {
    for (const [index, item] of items.entries()) {
      const before = items[index - 1];
      if (typeof item !== "string") {
        const folds = item.open === "(" && ["join", "resolve", "URL", "dirname"].includes(before);
        if (folds) judge(call(before, item));
        walk(item.items, folds);
        const imports = item.open === "(" && before === "import";
        if (imports) judgeImport(item.items[0]);
      } else if (item === "const" || item === "let") {
        const end = items.indexOf(";", index);
        const rest = items.slice(index + 2, end === -1 ? items.length : end);
        const value = rest.slice(rest.indexOf("=") + 1);
        if (value.length === 1 && isQuoted(value[0])) {
          constants.set(items[index + 1], { text: value[0].slice(1, -1) });
        } else constants.set(items[index + 1], { path: evaluate(value) });
      } else if (isTemplate(item)) {
        judge(template(item));
      } else if (isQuoted(item)) {
        const text = item.slice(1, -1);
        if (before === "from" || before === "import") judgeImport(item);
        // A literal inside join/resolve/URL was judged with its base.
        if (!used && climbs(text) && !text.startsWith("/")) judge(append(here, text));
      }
    }
  };

  function judgeImport(item) {
    const name = isQuoted(item) ? /^.@gwenjs\/([\w-]+)/.exec(item)?.[1] : undefined;
    if (name !== undefined) judge(`packages/${name}`);
  }

  walk(tree(source), false);
  return [...found].sort();
}

/** The folder of a test's package, then those of its workspace dependencies, transitively. */
export function allowedFor(root, file) {
  const dirs = [file.split("/").slice(0, 2).join("/")];
  for (const dir of dirs) {
    const manifest = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
    const names = Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    });
    for (const name of names) {
      const next = `packages/${name.replace("@gwenjs/", "")}`;
      if (name.startsWith("@gwenjs/") && !dirs.includes(next)) dirs.push(next);
    }
  }
  return dirs.filter((dir) => existsSync(join(root, dir)));
}

/** Runs the files of one package in one vitest. Each file must run a test, in one project at least. */
async function runPackage(dir, files) {
  const entry = createRequire(join(dir, "package.json")).resolve("vitest/node");
  const { createVitest } = await import(pathToFileURL(entry).href);
  const vitest = await createVitest("test", { root: dir, watch: false });
  try {
    // vitest 4 renamed `init` to `standalone`; physics3d-fracture is still on 3.
    await (vitest.standalone ?? vitest.init).call(vitest);
    const specs = await vitest.globTestSpecifications();
    const listed = specs.filter((spec) => files.includes(spec.moduleId));
    const result = await vitest.runTestSpecifications(listed);
    const ran = new Set();
    let ok = result.unhandledErrors.length === 0;
    for (const module of result.testModules) {
      ok &&= module.ok();
      for (const test of module.children.allTests()) {
        if (test.result().state !== "skipped") ran.add(module.moduleId);
      }
    }
    for (const file of files.filter((name) => !ran.has(name))) {
      console.error(`repo-scans: no test ran in ${file}`);
      ok = false;
    }
    return ok;
  } finally {
    await vitest.close();
  }
}

/** One child per package: vitest reads its config and `process.cwd()` there. */
function runAll(root, tests) {
  const missing = tests.filter((test) => !existsSync(join(root, test)));
  for (const test of missing) console.error(`repo-scans: missing listed file ${test}`);
  if (missing.length > 0 || tests.length === 0) return false;
  const packages = Map.groupBy(tests, (test) => test.split("/").slice(0, 2).join("/"));
  let ok = true;
  for (const [dir, files] of packages) {
    console.log(`repo-scans: ${dir}, ${files.length} file(s)`);
    const cwd = realpathSync(join(root, dir));
    const paths = files.map((file) => realpathSync(join(root, file)));
    const args = [fileURLToPath(import.meta.url), "--package", ...paths];
    const child = spawnSync(process.execPath, args, { cwd, stdio: "inherit" });
    ok &&= child.status === 0;
  }
  return ok;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [first, ...rest] = process.argv.slice(2);
  let ok;
  if (first === "--package") ok = await runPackage(process.cwd(), rest);
  else {
    const root = first ?? join(dirname(fileURLToPath(import.meta.url)), "..");
    const list = rest[0] ? JSON.parse(readFileSync(rest[0], "utf8")) : SCANS;
    ok = runAll(root, list.map(([test]) => test));
  }
  // vitest sets `exitCode` for what no module reports.
  process.exit(ok ? (process.exitCode ?? 0) : 1);
}
