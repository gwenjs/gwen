/**
 * A real dev server of the suite gets a dependency cache folder of its own.
 * Vite's default is `node_modules/.vite` next to the nearest package.json, shared by every server
 * rooted in the same fixture, from every test file and from both vitest projects (dev and prod).
 * Their optimizer commits delete each other's `deps` folder (`ENOTEMPTY` / `ENOENT`).
 * Same name and signature as Vite's `createServer`: a test file only changes its import.
 * Each server gets a fresh `server-XXXXXX` folder from `mkdtempSync`, unique whatever the vitest pool
 * (processes or threads) and whatever the number of servers, and the cache sits in its `.vite`
 * subfolder, as Vite's own does. The run's cache root is removed by tests/vite-cache-root.setup.ts.
 */

import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import {
  createServer as createViteServer,
  type InlineConfig,
  type Plugin,
  type ViteDevServer,
} from "vite";
import { inject } from "vitest";

export function createServer(config: InlineConfig): Promise<ViteDevServer> {
  const cacheDir = join(mkdtempSync(join(inject("viteCacheRoot"), "server-")), ".vite");
  return createViteServer({ ...config, cacheDir: config.cacheDir ?? cacheDir });
}

/**
 * A test server that restarts does not test Vite's dependency optimizer, and a cold pre-bundle is the
 * only load-sensitive step of `createServer` and `close()` that these tests do not test.
 * `gwen()` adds its `@gwenjs/*` entries to `optimizeDeps.include` in its own `config` hook, and arrays
 * concatenate on merge, so only a plugin that runs after the merge can empty them. Put it last.
 */
export function withoutPrebundle(): Plugin {
  return {
    name: "test:no-prebundle",
    configResolved(config) {
      config.optimizeDeps.include = [];
      for (const environment of Object.values(config.environments)) {
        environment.optimizeDeps.include = [];
      }
    },
  };
}
