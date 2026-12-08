import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PREFIXES =
  "CORE KIT SCHEMA APP VITE MATH PHYSICS2D PHYSICS3D RENDERER CAMERA CONFORMANCE AUDIO ASSETS RENDERER_THREE INSPECTOR".split(
    " ",
  );
const ANCHORS =
  "app-config-conflict app-config-invalid app-config-load-failed app-module-entry-missing app-module-load-failed app-module-setup-failed app-plugin-not-declarative app-plugin-requirement-missing app-plugin-requirement-order app-service-provider-missing camera-empty-path camera-follow-target-dead camera-follow-target-dormant camera-follow-target-no-transform camera-invalid-follow-options camera-invalid-shake-options camera-not-a-camera camera-perspective-fallback camera-priority-conflict camera-viewport-not-found conformance-attw conformance-augment-target conformance-base-not-extensible conformance-dev-pin conformance-exports-invalid conformance-extension-entry conformance-extension-official conformance-extension-peer conformance-hook-dynamic-name conformance-hook-foreign-namespace conformance-hook-namespace-invalid conformance-hook-reserved conformance-hook-undeclared conformance-import-deep conformance-import-forbidden-entry conformance-import-foreign-plugin conformance-import-internal conformance-import-not-public conformance-import-undeclared conformance-invalid-spec conformance-lockfile-drift conformance-manifest conformance-peer-range conformance-peer-unused conformance-private-export conformance-publint conformance-readme-export-missing conformance-runtime-composable-context conformance-runtime-dev-warning conformance-runtime-extension conformance-runtime-extension-api conformance-runtime-frame-event conformance-runtime-module conformance-runtime-options conformance-runtime-per-entity-path conformance-runtime-provides conformance-runtime-reentry conformance-runtime-remove-leak conformance-runtime-requires conformance-runtime-shape conformance-runtime-teardown conformance-runtime-two-engines conformance-snapshot-mismatch conformance-test-mocks-framework core-actor-circular-ownership core-actor-no-live-instance core-actor-plugin-not-ready core-actor-pool-exhausted core-actor-pool-no-component core-actor-spawn-pending core-advance-reentrant core-archetype-limit-reached core-buffer-length-mismatch core-component-layout-invalid core-component-lookup-stale core-component-type-in-use core-component-type-limit-reached core-component-write-rejected core-definition-incomplete core-engine-disposed core-engine-local-reentrant core-entity-limit-reached core-entity-not-alive core-error-handler-failed core-frame-loop-error core-hook-name-invalid core-introspection-page-invalid core-invalid-chunk-size core-invalid-component-schema core-invalid-component-type core-invalid-config core-invalid-engine core-invalid-entity-id core-invalid-max-entities core-invalid-parent core-invalid-scene-route core-invalid-shared-buffer core-invalid-state-transition core-layout-dispose-failed core-layout-handle-not-spawned core-layout-load-failed core-memory-view-detached core-memory-view-invalid core-outside-actor-context core-outside-cleanup-context core-outside-engine-context core-outside-layout-context core-outside-scene-context core-outside-system-context core-plugin-dependency-missing core-plugin-extension-api-mismatch core-plugin-in-use core-plugin-invalid-shape core-plugin-not-found core-plugin-options-invalid core-plugin-provide-duplicate core-plugin-provide-missing core-plugin-provide-undeclared core-plugin-runtime-error core-plugin-setup-error core-query-capacity-exceeded core-query-invalid core-query-per-entity-path core-scene-preload-failed core-shared-buffer-alloc-failed core-shared-memory-exhausted core-shared-memory-invalid-size core-shared-memory-sentinel-overwrite core-storage-inconsistent core-transform-ref-invalid core-tween-pool-exhausted core-uncaught-error core-unhandled-rejection core-wasm-abi-mismatch core-wasm-capacity-exhausted core-wasm-channel-not-found core-wasm-export-missing core-wasm-glue-mismatch core-wasm-load-error core-wasm-module-abi-mismatch core-wasm-module-no-memory core-wasm-module-not-found core-wasm-module-region-invalid core-wasm-module-region-too-small core-wasm-not-initialized core-wasm-panic core-wasm-region-not-found core-wasm-timeout core-wasm-variant-mismatch kit-module-invalid kit-plugin-setup-failed kit-source-transform-duplicate kit-source-transform-invalid math-invalid-hex-color physics2d-body-already-exists physics2d-body-not-found physics2d-body-not-kinematic physics2d-buffer-length-mismatch physics2d-invalid-body-kind physics2d-invalid-collider physics2d-invalid-layers physics2d-invalid-length-unit physics2d-invalid-option physics2d-invalid-path-request physics2d-invalid-position physics2d-invalid-prefab-extension physics2d-invalid-query physics2d-invalid-step-delta physics2d-not-initialized physics2d-position-component-required physics2d-stale-body-handle physics2d-stale-entity physics2d-suspect-collider-size physics2d-suspect-gravity physics2d-tilemap-chunk-already-loaded physics2d-tilemap-chunk-not-loaded physics2d-transform-owned-by-body physics2d-unknown-layer physics2d-vite-pipeline-missing physics2d-wasm-variant-mismatch physics3d-body-already-exists physics3d-body-not-found physics3d-body-not-kinematic physics3d-buffer-length-mismatch physics3d-bvh-callback-hang physics3d-bvh-load-failed physics3d-bvh-worker-timeout physics3d-character-controller-limit-reached physics3d-character-controller-not-found physics3d-collider-already-exists physics3d-collider-not-found physics3d-convex-fallback physics3d-invalid-body-kind physics3d-invalid-collider physics3d-invalid-compound physics3d-invalid-joint physics3d-invalid-layers physics3d-invalid-mesh-buffer physics3d-invalid-navgrid physics3d-invalid-path-request physics3d-invalid-query physics3d-invalid-shape physics3d-invalid-step-delta physics3d-joint-not-found physics3d-mesh-fallback physics3d-mesh-rebuild-failed physics3d-navgrid-not-initialized physics3d-no-rigid-body physics3d-not-initialized physics3d-stale-entity physics3d-unknown-layer physics3d-unknown-material physics3d-vite-pipeline-missing physics3d-wasm-variant-mismatch renderer-already-registered renderer-conformance-failed renderer-contract-version renderer-mount-failed renderer-layer-order-conflict renderer-missing-layer renderer-screen-resize-observer-not-available renderer-screen-to-world-perspective renderer-screen-viewport-not-found renderer-surface-invalid renderer-unavailable-camera renderer-unknown-layer schema-invalid-config schema-modules-required vite-bvh-prebake-failed vite-hot-path-lookup vite-main-scene-unknown vite-scene-name-duplicate vite-scene-name-unresolved vite-transform-edit-conflict vite-transform-parse-failed vite-transform-unit-failed vite-transform-unsupported vite-variant-required vite-wasm-module-duplicate vite-hmr-no-boundary vite-hmr-file-list-changed vite-hmr-scene-set-changed vite-hmr-router-changed vite-hmr-component-layout-changed vite-hmr-plugin-in-use vite-hmr-extension-api-mismatch vite-hmr-plugin-swap-failed vite-hmr-engine-not-running vite-hmr-module-changed vite-hmr-config-changed vite-hmr-wasm-rebuilt"
    .split(" ")
    .sort();

function text(rel: string): string {
  const full = path.join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

function pull(source: string, pattern: RegExp): string[] {
  return [...source.matchAll(pattern)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

describe("errors pages", () => {
  it("the EN and FR errors pages hold the same anchors", () => {
    const english = text("docs/api/errors.md");
    const french = text("docs/fr/api/errors.md");
    const anchors = pull(english, /\{#([a-z0-9-]+)\}/g).sort();
    expect(anchors).toEqual(ANCHORS);
    expect(pull(french, /\{#([a-z0-9-]+)\}/g).sort()).toEqual(anchors);
    const prefix = /^\| `([A-Z][A-Z0-9_]*)`\s+\|/gm;
    expect(pull(english, new RegExp(prefix))).toEqual(PREFIXES);
    expect(pull(french, new RegExp(prefix))).toEqual(PREFIXES);
  });

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s has a section for each provider code and does not list it as reserved",
    (rel) => {
      const page = text(rel);
      for (const [code, anchor] of [
        ["APP:PLUGIN_REQUIREMENT_MISSING", "app-plugin-requirement-missing"],
        ["APP:PLUGIN_REQUIREMENT_ORDER", "app-plugin-requirement-order"],
        ["APP:SERVICE_PROVIDER_MISSING", "app-service-provider-missing"],
      ] as const) {
        expect(page).toContain(`### ${code} {#${anchor}}`);
        expect(page).not.toContain(`- \`${code}\` {#${anchor}}`);
      }
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s documents CORE:INTROSPECTION_PAGE_INVALID with Cause and Fix and does not list it as reserved",
    (rel) => {
      const page = text(rel);
      const head = "### CORE:INTROSPECTION_PAGE_INVALID {#core-introspection-page-invalid}";
      expect(page).toContain(head);
      expect(page).not.toContain(
        "- `CORE:INTROSPECTION_PAGE_INVALID` {#core-introspection-page-invalid}",
      );
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain("Cause. ");
      expect(section).toContain("Fix. ");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s documents CORE:COMPONENT_LOOKUP_STALE with Cause and Fix and does not list it as reserved",
    (rel) => {
      const page = text(rel);
      const head = "### CORE:COMPONENT_LOOKUP_STALE {#core-component-lookup-stale}";
      expect(page).toContain(head);
      expect(page).not.toContain("- `CORE:COMPONENT_LOOKUP_STALE` {#core-component-lookup-stale}");
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain("Cause. ");
      expect(section).toContain("Fix. ");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s documents CORE:ACTOR_SPAWN_PENDING with Cause and Fix and does not list it as reserved",
    (rel) => {
      const page = text(rel);
      const head = "### CORE:ACTOR_SPAWN_PENDING {#core-actor-spawn-pending}";
      expect(page).toContain(head);
      expect(page).not.toContain("- `CORE:ACTOR_SPAWN_PENDING` {#core-actor-spawn-pending}");
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain("Cause. ");
      expect(section).toContain("Fix. ");
      for (const reader of ["placeActor", "useChildren().add", "useActor", "useActorQuery"]) {
        expect(section).toContain(reader);
      }
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s documents CAMERA:INVALID_SHAKE_OPTIONS with Cause and Fix and does not list it as reserved",
    (rel) => {
      const page = text(rel);
      const head = "### CAMERA:INVALID_SHAKE_OPTIONS {#camera-invalid-shake-options}";
      expect(page).toContain(head);
      expect(page).not.toContain(
        "- `CAMERA:INVALID_SHAKE_OPTIONS` {#camera-invalid-shake-options}",
      );
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain("Cause. ");
      expect(section).toContain("Fix. ");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s documents CAMERA:NOT_A_CAMERA with Cause and Fix and does not list it as reserved",
    (rel) => {
      const page = text(rel);
      const head = "### CAMERA:NOT_A_CAMERA {#camera-not-a-camera}";
      expect(page).toContain(head);
      expect(page).not.toContain("- `CAMERA:NOT_A_CAMERA` {#camera-not-a-camera}");
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain("Cause. ");
      expect(section).toContain("Fix. ");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s documents CAMERA:FOLLOW_TARGET_DEAD, CAMERA:FOLLOW_TARGET_DORMANT, CAMERA:FOLLOW_TARGET_NO_TRANSFORM and CAMERA:INVALID_FOLLOW_OPTIONS with Cause and Fix",
    (rel) => {
      const page = text(rel);
      for (const [code, anchor] of [
        ["CAMERA:FOLLOW_TARGET_DEAD", "camera-follow-target-dead"],
        ["CAMERA:FOLLOW_TARGET_DORMANT", "camera-follow-target-dormant"],
        ["CAMERA:FOLLOW_TARGET_NO_TRANSFORM", "camera-follow-target-no-transform"],
        ["CAMERA:INVALID_FOLLOW_OPTIONS", "camera-invalid-follow-options"],
      ] as const) {
        const head = `### ${code} {#${anchor}}`;
        expect(page).toContain(head);
        const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
        expect(section).toContain("Cause. ");
        expect(section).toContain("Fix. ");
      }
    },
  );

  it.each([
    ["docs/api/errors.md", "Dev builds only, a warning"],
    ["docs/fr/api/errors.md", "Builds dev seulement, un avertissement"],
  ])(
    "%s documents CORE:ACTOR_POOL_NO_COMPONENT as a dev warning with Cause and Fix",
    (rel, dev) => {
      const page = text(rel);
      const head = "### CORE:ACTOR_POOL_NO_COMPONENT {#core-actor-pool-no-component}";
      expect(page).toContain(head);
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain(`Cause. ${dev}`);
      expect(section).toContain("`pool:<actorName>`");
      expect(section).toContain("`engine.errors`");
      expect(section).toContain("Fix. ");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s names offsetSpace in the Cause of CAMERA:INVALID_FOLLOW_OPTIONS",
    (rel) => {
      const page = text(rel);
      const head = "### CAMERA:INVALID_FOLLOW_OPTIONS {#camera-invalid-follow-options}";
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      const cause = section.slice(section.indexOf("Cause. "), section.indexOf("Fix. "));
      const fix = section.slice(section.indexOf("Fix. "));
      expect(cause).toContain("`offsetSpace`");
      expect(cause).toContain('`"world"`');
      expect(cause).toContain('`"heading"`');
      expect(fix).toContain("`offsetSpace`");
    },
  );

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s names the follow verbs in the Cause of CAMERA:NOT_A_CAMERA",
    (rel) => {
      const page = text(rel);
      const head = "### CAMERA:NOT_A_CAMERA {#camera-not-a-camera}";
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      const cause = section.slice(section.indexOf("Cause. "), section.indexOf("Fix. "));
      expect(cause).toContain("`setCameraFollow`");
      expect(cause).toContain("`clearCameraFollow`");
    },
  );

  it("core-bridge pages exist in EN and FR", () => {
    expect(existsSync(path.join(root, "docs/api/core-bridge.md"))).toBe(true);
    expect(existsSync(path.join(root, "docs/fr/api/core-bridge.md"))).toBe(true);
  });

  it.each(["docs/api/errors.md", "docs/fr/api/errors.md"])(
    "%s documents CORE:WASM_EXPORT_MISSING with Cause and Fix",
    (rel) => {
      const page = text(rel);
      const head = "### CORE:WASM_EXPORT_MISSING {#core-wasm-export-missing}";
      expect(page).toContain(head);
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain("Cause. ");
      expect(section).toContain("Fix. ");
    },
  );

  it("PHYSICS3D:WASM_VARIANT_MISMATCH documents the absent exports in EN and FR", () => {
    for (const rel of ["docs/api/errors.md", "docs/fr/api/errors.md"]) {
      const page = text(rel);
      const head = "### PHYSICS3D:WASM_VARIANT_MISMATCH {#physics3d-wasm-variant-mismatch}";
      const section = page.slice(page.indexOf(head)).split("\n### ")[0] ?? "";
      expect(section).toContain("Cause. ");
      expect(section).toContain("Fix. ");
      expect(section).toContain("absent");
      expect(section).toContain("Missing WASM exports:");
    }
  });
});
