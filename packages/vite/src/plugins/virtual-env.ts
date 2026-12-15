import { createRequire } from "node:module";
import type { Plugin } from "vite";
import { devFromResolvedConfig } from "./dev-from-config.js";

const ENV_VIRTUAL = "virtual:gwen/env";
const RESOLVED_ENV = "\0" + ENV_VIRTUAL;

/**
 * Provides runtime constants injected at build time via `virtual:gwen/env`.
 *
 * @example Usage in game code
 * ```ts
 * import { GWEN_VERSION, GWEN_DEV } from 'virtual:gwen/env'
 *
 * console.log(GWEN_VERSION) // '1.0.0'
 * console.log(GWEN_DEV)     // false
 * ```
 */
export function gwenVirtualPlugin(): Plugin {
  let dev = true;

  return {
    name: "gwen:virtual",

    configResolved(config) {
      dev = devFromResolvedConfig(config);
    },

    resolveId(id) {
      if (id === ENV_VIRTUAL) return RESOLVED_ENV;
    },

    load(id) {
      if (id !== RESOLVED_ENV) return;

      // Read version from @gwenjs/core package.json
      let version = "0.0.0";
      try {
        const require = createRequire(import.meta.url);
        const pkg: unknown = require("@gwenjs/core/package.json");
        const found =
          typeof pkg === "object" && pkg !== null && "version" in pkg ? pkg.version : undefined;
        if (typeof found === "string") version = found;
      } catch {
        // Fall back to '0.0.0' if the package is not resolvable
      }

      return [`export const GWEN_VERSION = '${version}'`, `export const GWEN_DEV = ${dev}`].join(
        "\n",
      );
    },
  };
}
