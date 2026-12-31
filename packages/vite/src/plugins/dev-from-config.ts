import type { ResolvedConfig } from "vite";

/**
 * The GWEN dev flag for this Vite run.
 *
 * - Build: follows the Vite mode. `vite build` (mode `production`) gives `false`;
 *   `vite build --mode development` gives `true`. NODE_ENV is not read: Vite
 *   defaults `NODE_ENV` to `production` on build when it is unset, so
 *   `import.meta.env.DEV` stays `false` for `--mode development`
 *   (vite.dev/guide/env-and-mode, "NODE_ENV and Modes").
 * - Serve and preview: `true`, whatever `NODE_ENV` and the mode are. Vite's
 *   `import.meta.env.DEV` follows `NODE_ENV`: a dev server with a production core swaps nothing.
 */
export function devFromResolvedConfig(config: Pick<ResolvedConfig, "command" | "mode">): boolean {
  return config.command === "serve" || config.mode === "development";
}
