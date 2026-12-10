/**
 * @file `gwen:physics3d-optimizer` Vite plugin — Phase 1. Exported from `@gwenjs/physics3d/module`.
 *
 * Detects imperative spatial query calls (`physics.castRay`, `physics.castShape`,
 * `physics.overlapShape`) inside `onUpdate`/`onBeforeUpdate`/`onAfterUpdate`
 * callbacks and emits Vite build warnings to guide developers toward the
 * composable query system (`useRaycast`, `useShapeCast`, etc.).
 */

import type { Plugin } from "vite";
import { PhysicsQueryWalker } from "./walker";
import type { PhysicsMethod } from "./walker";

// ─── Options ─────────────────────────────────────────────────────────────────

/**
 * Options for {@link gwenPhysics3DOptimizerPlugin}.
 */
export interface GwenPhysics3DOptimizerOptions {
  /**
   * Plugin operating mode.
   *
   * `'warn'` emits Vite warnings for detected anti-patterns and does not
   * modify source code.
   *
   * @default 'warn'
   */
  mode?: "warn";

  /**
   * Enable verbose logging of detected patterns to the console.
   * @default false
   */
  debug?: boolean;

  /**
   * File extensions to analyse.  Only files ending with one of these
   * extensions are processed by the transform hook.
   *
   * @default ['.ts', '.tsx']
   */
  extensions?: string[];
}

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * Maps each imperative physics method to its composable equivalent.
 * Used to produce actionable warning messages.
 */
const METHOD_TO_COMPOSABLE: Record<PhysicsMethod, string> = {
  castRay: "useRaycast",
  castShape: "useShapeCast",
  overlapShape: "useOverlap",
};

// ─── Plugin ───────────────────────────────────────────────────────────────────

/**
 * `gwen:physics3d-optimizer` — opt-in Vite plugin that warns about imperative
 * physics query calls made inside hot-path frame-loop callbacks.
 *
 * **Phase 1 (warn only):** detects `physics.castRay`, `physics.castShape`, and
 * `physics.overlapShape` inside `onUpdate` / `onBeforeUpdate` / `onAfterUpdate`
 * and emits a Vite warning pointing developers to the equivalent composable.
 *
 * **Opt-in:** this plugin is NOT included in `gwen()` automatically.
 * Add it explicitly to your Vite config:
 *
 * ```ts
 * // vite.config.ts
 * import { gwen } from '@gwenjs/vite';
 * import { gwenPhysics3DOptimizerPlugin } from '@gwenjs/physics3d/module';
 *
 * export default defineConfig({
 *   plugins: [
 *     gwen(),
 *     gwenPhysics3DOptimizerPlugin({ debug: true }), // ← opt-in
 *   ],
 * });
 * ```
 *
 * @param options - Plugin configuration options.
 * @returns A Vite plugin instance.
 */
export function gwenPhysics3DOptimizerPlugin(options: GwenPhysics3DOptimizerOptions = {}): Plugin {
  const { debug = false, extensions = [".ts", ".tsx"] } = options;

  return {
    name: "gwen:physics3d-optimizer",
    enforce: "pre",

    /**
     * Analyse TypeScript files for imperative physics query anti-patterns.
     *
     * Skips files that do not match the configured extensions, and skips any
     * file whose source does not contain any of the watched method names (fast
     * bailout before parsing).
     *
     * Phase 1: emits Vite warnings only; source is never modified (returns `null`).
     * A module that names a watched method and has a syntax error is the one exception: it
     * fails the build, because the parse is strict.
     *
     * @param code - Source code of the module being transformed.
     * @param id   - Resolved module ID (file path).
     * @returns `null` — this plugin never modifies source in Phase 1.
     * @throws {GwenError} `VITE:TRANSFORM_PARSE_FAILED` when `code` names a watched method and
     *   cannot be parsed.
     */
    transform(code: string, id: string) {
      if (!extensions.some((ext) => id.endsWith(ext))) return null;

      // Fast bailout: skip files with none of the target method names.
      if (
        !code.includes("castRay") &&
        !code.includes("castShape") &&
        !code.includes("overlapShape")
      ) {
        return null;
      }

      const walker = new PhysicsQueryWalker(id);
      const patterns = walker.walk(code);

      for (const pattern of patterns) {
        const message =
          `[gwen:physics3d-optimizer] Imperative physics query detected in hot path. ` +
          `physics.${pattern.method}() was called inside ${pattern.callbackType}() ` +
          `in ${pattern.filename} (offset ${pattern.start}–${pattern.end}). ` +
          `Replace with \`${METHOD_TO_COMPOSABLE[pattern.method]}()\` for zero-copy SAB reads.`;

        if (debug) {
          // eslint-disable-next-line no-console
          console.warn(message);
        }

        this.warn(message);
      }

      return null;
    },
  };
}
