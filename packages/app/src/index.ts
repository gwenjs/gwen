/**
 * @file @gwenjs/app — public API surface.
 *
 * This is the primary entry point for GWEN project configuration and the
 * module system orchestrator. Import `defineConfig` here in `gwen.config.ts`.
 *
 * ⚠️  This module is browser-safe. Node.js-only APIs (resolveGwenConfig,
 * GwenApp) are exported from `@gwenjs/app/resolve` to avoid bundling
 * server-side dependencies (c12, fs, etc.) into the browser bundle.
 *
 * @example
 * ```typescript
 * // gwen.config.ts
 * import { defineConfig } from '@gwenjs/app'
 * import physics2d from '@gwenjs/physics2d/module'
 * export default defineConfig({
 *   modules: [physics2d({ pixelsPerMeter: 50 })],
 *   engine: { maxEntities: 5_000 },
 * })
 * ```
 */

// ─── Config helpers (browser-safe) ───────────────────────────────────────────

export { defineConfig } from "./types";
export { generateScenesDts, writeScenesDts } from "./scenes-dts.js";
export { GwenAppConfigError } from "./config-error";
export type {
  GwenUserConfig,
  ResolvedGwenConfig,
  GwenModuleEntry,
  /** Re-exported for convenience — build hooks live in kit but are surfaced here. */
  GwenBuildHooks,
} from "./types";
/**
 * What each contract entry (`#gwen/<entry>`) exports. Re-exported for a game: under strict pnpm
 * it cannot import `@gwenjs/schema`.
 */
export type { GwenContractEntries } from "@gwenjs/schema";

// ─── Module authoring API (re-exported from @gwenjs/kit) ──────────────────

/**
 * Define a GWEN module — the primary way to extend a project's build pipeline.
 * Re-exported from `@gwenjs/kit` so that consumers only need to import
 * from `@gwenjs/app` for both project configuration and module authoring.
 */
export { defineGwenModule } from "@gwenjs/kit/module";
export type { GwenModule, GwenModuleDefinition, GwenKit } from "@gwenjs/kit/module";
export type { AutoImport } from "@gwenjs/kit";
