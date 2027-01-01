/**
 * `gwen:not-compiled`: one warning per installed package that `gwenLibrary()` did not compile, once
 * per build and per start of the dev server.
 *
 * A build transforms each file of a package. The dev server serves most of them pre-bundled: the
 * optimizer reads their own files, and keeps what it found beside the bundles for the next starts.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DevEnvironment, Logger, Plugin, Rolldown } from "vite";
import { GwenError } from "@gwenjs/schema";
import { ViteErrorCodes } from "../errors.generated.js";
import { notCompiled, WORDS } from "../pipeline/not-compiled.js";
import { pathWithoutQuery } from "../pipeline/parse.js";

const NAME = "gwen:not-compiled";
/** In the folder of the optimizer: Vite replaces and removes it with the bundles it describes. */
const RECORD = "gwen-not-compiled.json";
const PAGE = "https://gwenjs.github.io/gwen/kit/publish-a-kit";
const FOLDER = "/node_modules/";

/** The installed package of the module `id`. None for `@gwenjs/*`, nor for the cache of Vite. */
function installedPackage(
  id: string,
  cacheDir: string,
): { readonly name: string; readonly folder: string } | undefined {
  if (id.startsWith("\0")) return undefined;
  const file = pathWithoutQuery(id).replaceAll("\\", "/");
  const at = file.lastIndexOf(FOLDER);
  // A pre-bundled file holds several packages: it is never read as one of them.
  if (at < 0 || file.startsWith(`${cacheDir}/`)) return undefined;
  const start = at + FOLDER.length;
  const [first = "", second = ""] = file.slice(start).split("/");
  const name = first.startsWith("@") ? `${first}/${second}` : first;
  if (name.startsWith(".") || name.startsWith("@gwenjs/")) return undefined;
  return { name, folder: file.slice(0, start + name.length) };
}

/** What the run that wrote the cache in use found: Vite has removed a cache it will not reuse. */
function recorded(metadata: NonNullable<DevEnvironment["depsOptimizer"]>["metadata"]): string[] {
  const [first] = Object.values(metadata.optimized);
  if (first === undefined) return [];
  try {
    const names: unknown = JSON.parse(readFileSync(join(dirname(first.file), RECORD), "utf8"));
    return Array.isArray(names) ? names.filter((name) => typeof name === "string") : [];
  } catch {
    // No file: that run found nothing.
    return [];
  }
}

export function gwenNotCompiledPlugin(): Plugin {
  let said = new Set<string>();
  /** The folders found not compiled: their other files are not parsed. */
  let raw = new Set<string>();
  let logger: Logger | undefined;
  let cacheDir = "";

  function say(name: string): void {
    if (said.has(name)) return;
    said.add(name);
    const error = new GwenError(
      ViteErrorCodes.PACKAGE_NOT_COMPILED,
      `The package "${name}" is not compiled. In your game it can lose a name in messages, the actors an actor needs, and a composable after \`await\`.`,
      {
        hint: `Its author fixes it with \`gwenLibrary()\`: update the package, or tell them. ${PAGE}`,
      },
    );
    logger?.warn(error.message);
  }

  async function check(code: string, id: string): Promise<null> {
    const found = installedPackage(id, cacheDir);
    if (found === undefined || raw.has(found.folder)) return null;
    if ((await notCompiled(code)) === undefined) return null;
    raw.add(found.folder);
    say(found.name);
    return null;
  }

  const optimizer: Rolldown.Plugin = {
    name: NAME,
    transform: { filter: { code: WORDS }, handler: check },
    generateBundle() {
      const names = new Set<string>();
      for (const id of this.getModuleIds()) {
        const found = installedPackage(id, cacheDir);
        if (found !== undefined && raw.has(found.folder)) names.add(found.name);
      }
      if (names.size === 0) return;
      this.emitFile({ type: "asset", fileName: RECORD, source: JSON.stringify([...names]) });
    },
  };

  return {
    name: NAME,
    enforce: "pre",
    // One instance for the environments of a build: they say a package once between them.
    sharedDuringBuild: true,
    config() {
      said = new Set();
      raw = new Set();
    },
    configEnvironment: () => ({ optimizeDeps: { rolldownOptions: { plugins: [optimizer] } } }),
    configResolved(config) {
      logger = config.logger;
      cacheDir = config.cacheDir;
    },
    configureServer(server) {
      for (const { depsOptimizer } of Object.values(server.environments)) {
        if (depsOptimizer === undefined) continue;
        const { init } = depsOptimizer;
        // No hook of Vite tells that a cache is reused, and then the optimizer reads nothing.
        depsOptimizer.init = async () => {
          await init();
          for (const name of recorded(depsOptimizer.metadata)) say(name);
        };
      }
    },
    transform: { order: "pre", filter: { code: WORDS }, handler: check },
  };
}
