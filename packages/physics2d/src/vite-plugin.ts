/**
 * @file gwen:physics2d — deprecated Vite plugin. It registers nothing.
 *
 * Layer inlining is the `physics:layer-inline` unit of the physics2d module.
 * `gwen()` must be in the Vite config.
 */

import type { Plugin } from "vite";
import { GwenError } from "@gwenjs/schema";
import { Physics2DErrorCodes } from "./errors";

/** Options for {@link physics2dVitePlugin}. The plugin takes none. */
export type Physics2DVitePluginOptions = Record<never, never>;

function hasPipeline(plugins: readonly Plugin[]): boolean {
  for (const plugin of plugins) {
    if (plugin.name !== "gwen:transform-pipeline") continue;
    const candidate: unknown = plugin.api;
    if (typeof candidate !== "object" || candidate === null || !("register" in candidate)) {
      return false;
    }
    return typeof candidate.register === "function";
  }
  return false;
}

/**
 * `gwen:physics2d` — Vite plugin that checks `gwen:transform-pipeline` is in the Vite config.
 * It registers no unit: the physics2d module registers `physics:layer-inline`.
 *
 * @deprecated Use the `@gwenjs/physics2d` module. It is removed in a later release.
 *
 * @param _options - Kept so {@link Physics2DVitePluginOptions} stays on the signature.
 * @returns A Vite {@link Plugin}.
 *
 * @example
 * ```ts
 * // Layer inlining needs the physics2d module in gwen.config.ts.
 * ```
 *
 * @since 1.0.0
 */
export function physics2dVitePlugin(_options: Physics2DVitePluginOptions = {}): Plugin {
  return {
    name: "gwen:physics2d",
    configResolved(config) {
      if (!hasPipeline(config.plugins)) {
        throw new GwenError(
          Physics2DErrorCodes.VITE_PIPELINE_MISSING,
          "gwen:transform-pipeline is not in the Vite config.",
          {
            composable: "physics2dVitePlugin",
            hint:
              process.env["NODE_ENV"] !== "production"
                ? "Add gwen() from @gwenjs/vite before the physics plugin."
                : undefined,
          },
        );
      }
    },
  };
}
