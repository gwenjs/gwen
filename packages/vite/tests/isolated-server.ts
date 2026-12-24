/**
 * A real dev server of the suite gets a dependency cache folder of its own.
 * Vite's default is `node_modules/.vite` next to the nearest package.json, shared by every server
 * rooted in the same fixture, from every test file and from both vitest projects (dev and prod).
 * Their optimizer commits delete each other's `deps` folder (`ENOTEMPTY` / `ENOENT`).
 * Same name and signature as Vite's `createServer`: a test file only changes its import.
 * Each server gets a fresh `server-XXXXXX` folder from `mkdtempSync`, unique whatever the vitest pool
 * (processes or threads) and whatever the number of servers, and the cache sits in its `.vite`
 * subfolder, as Vite's own does. The run's cache root is removed by tests/vite-cache-root.setup.ts.
 * The server's `close()` also waits for the dependency optimizer, see `closesAfterOptimizer`.
 */

import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  build as buildWithVite,
  createServer as createViteServer,
  resolveConfig as resolveViteConfig,
  type InlineConfig,
  type Plugin,
  type Rolldown,
  type ViteDevServer,
} from "vite";
import { inject } from "vitest";

/**
 * Vite looks up `localhost` when `server.host` is unset. Merge `server` key by key and set
 * `127.0.0.1` only when the caller set no host. A shallow `server ?? { host }` drops the caller's
 * `middlewareMode` and `hmr`, because those callers pass `server` without `host`.
 */
function withLoopbackHost(config: InlineConfig): InlineConfig {
  const server = config.server;
  if (server !== undefined && server.host !== undefined) return config;
  const host = "127.0.0.1";
  return { ...config, server: server === undefined ? { host } : { ...server, host } };
}

/** The folders an optimizer run writes in, and the old `deps` that a commit is removing. */
function tempFolders(cacheDir: string): string[] {
  if (!existsSync(cacheDir)) return [];
  return readdirSync(cacheDir).filter((name) => name.startsWith("deps") && name.includes("_temp_"));
}

/**
 * Vite's `close()` removes `deps_temp_*` even while rolldown writes in it: an unhandled ENOENT, or
 * the folder made again after `close()` resolved. This `close` first waits for the dependency scan,
 * then until no build is writing and no temp folder is still to be written, and only then calls
 * Vite's.
 * A plugin, because `server.restart()` puts the `close` of a new Vite server on the same object.
 */
function closesAfterOptimizer(): Plugin {
  /** Builds that have not reached `closeBundle`: they may write, even in a removed folder. */
  let building = 0;
  /** Builds whose `closeBundle` hooks are running. A hook that throws leaves its build here. */
  let closing = 0;
  /** Temp folders whose build has reached `generateBundle`. */
  const generated = new Set<string>();
  /** Temp folders of a scan that found no dependency: nothing is ever built in them. */
  const unused = new Set<string>();
  const builds: Rolldown.Plugin = {
    name: "test:optimizer-builds",
    buildStart() {
      building += 1;
    },
    generateBundle({ dir }) {
      if (dir !== undefined) generated.add(basename(dir));
    },
    // Before the caller's own `closeBundle`: nothing is written any more, even if theirs throws.
    closeBundle: {
      order: "pre",
      handler() {
        building -= 1;
        closing += 1;
      },
    },
  };
  const closed: Rolldown.Plugin = {
    name: "test:optimizer-closed",
    // After the caller's own `closeBundle`, so a closed build means theirs have run.
    closeBundle: {
      order: "post",
      handler() {
        closing -= 1;
      },
    },
  };
  // `closing` only counts while a temp folder is left: a failed build removes its own, so a
  // `closeBundle` of the caller that throws does not hold `close()`.
  const writing = (cacheDir: string): boolean =>
    building > 0 ||
    tempFolders(cacheDir).some(
      (folder) => !unused.has(folder) && (closing > 0 || !generated.has(folder)),
    );
  return {
    name: "test:close-after-optimizer",
    configEnvironment: () => ({
      optimizeDeps: { rolldownOptions: { plugins: [builds, closed] } },
    }),
    configureServer(server) {
      for (const [name, { depsOptimizer }] of Object.entries(server.environments)) {
        if (depsOptimizer === undefined) continue;
        const prefix = name === "client" ? "deps_temp_" : `deps_${name}_temp_`;
        const init = depsOptimizer.init;
        depsOptimizer.init = async () => {
          await init();
          // Runs right after the scan has started its run: the metadata is what that run builds.
          void depsOptimizer.scanProcessing?.then(() => {
            const { discovered, optimized } = depsOptimizer.metadata;
            if (Object.keys(discovered).length + Object.keys(optimized).length > 0) return;
            for (const folder of tempFolders(server.config.cacheDir)) {
              if (folder.startsWith(prefix)) unused.add(folder);
            }
          });
        };
      }
      const close = server.close.bind(server);
      server.close = async () => {
        for (;;) {
          const environments = Object.values(server.environments);
          await Promise.all(environments.map((each) => each.depsOptimizer?.scanProcessing));
          if (!writing(server.config.cacheDir)) break;
          await setTimeout(2);
        }
        await close();
      };
    },
  };
}

export function createServer(config: InlineConfig): Promise<ViteDevServer> {
  const cacheDir = join(mkdtempSync(join(inject("viteCacheRoot"), "server-")), ".vite");
  return createViteServer({
    ...withLoopbackHost(config),
    cacheDir: config.cacheDir ?? cacheDir,
    plugins: [...(config.plugins ?? []), closesAfterOptimizer()],
  });
}

type ResolveArgs = Parameters<typeof resolveViteConfig>;

export function resolveConfig(
  config: InlineConfig,
  command: ResolveArgs[1],
  defaultMode?: ResolveArgs[2],
  defaultNodeEnv?: ResolveArgs[3],
  isPreview?: ResolveArgs[4],
  patchConfig?: ResolveArgs[5],
  patchPlugins?: ResolveArgs[6],
): ReturnType<typeof resolveViteConfig> {
  return resolveViteConfig(
    withLoopbackHost(config),
    command,
    defaultMode,
    defaultNodeEnv,
    isPreview,
    patchConfig,
    patchPlugins,
  );
}

export function build(config?: InlineConfig): ReturnType<typeof buildWithVite> {
  return buildWithVite(withLoopbackHost(config ?? {}));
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
