/**
 * @file gwen:physics2d — deprecated Vite plugin. It registers no unit.
 *
 * `gwen()` must be in the Vite config.
 */

import type { Plugin } from "vite";
import { GwenError } from "@gwenjs/schema";
import { Physics2DErrorCodes } from "./errors";

/** Options for {@link physics2dVitePlugin}. The plugin takes none. */
export type Physics2DVitePluginOptions = Record<never, never>;

/** Given to a file that held `linkGroups`: it drops the links of its last run, in `physics-core`. */
const UNLINK = 'globalThis[Symbol.for("gwen.physicsUnlink")]?.(import.meta.url);';

/** The files that run as JavaScript. A stylesheet gets no line. */
const SCRIPTS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"];

/**
 * A file that held `linkGroups` once gets {@link UNLINK} at each transform, on its first line: with
 * the last call gone, it still says that its links left. `?raw` and `?url` do not run a file.
 */
function unlinkOnReload(): (code: string, id: string) => { code: string; map: null } | null {
  const linking = new Set<string>();
  return (code, id) => {
    const queryAt = id.indexOf("?");
    const file = queryAt < 0 ? id : id.slice(0, queryAt);
    if (file.includes("/node_modules/") || !SCRIPTS.some((end) => file.endsWith(end))) return null;
    const query = new URLSearchParams(id.slice(file.length));
    if (query.has("raw") || query.has("url")) return null;
    if (code.includes("linkGroups")) linking.add(file);
    return linking.has(file) ? { code: `${UNLINK}${code}`, map: null } : null;
  };
}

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
 * It registers no unit. In serve, it makes a removed `linkGroups` call remove its link.
 *
 * @deprecated Use the `@gwenjs/physics2d` module. It is removed in a later release.
 *
 * @param _options - Kept so {@link Physics2DVitePluginOptions} stays on the signature.
 * @returns A Vite {@link Plugin}.
 *
 * @since 1.0.0
 */
export function physics2dVitePlugin(_options: Physics2DVitePluginOptions = {}): Plugin {
  const unlink = unlinkOnReload();
  let serving = false;
  return {
    name: "gwen:physics2d",
    configResolved(config) {
      serving = config.command === "serve";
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
    transform: (code, id) => (serving ? unlink(code, id) : null),
  };
}
