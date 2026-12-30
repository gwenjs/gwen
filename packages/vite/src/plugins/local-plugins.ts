import { readdirSync, statSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import type { Plugin } from "vite";
import { bindServerDisposal, listen, underDir, watchFileList } from "../hmr/server.js";
import type { GwenViteOptions } from "../types.js";
import { createVirtualModule } from "../shared/virtual-module.js";

/** Directory scanned at `load` time. `false` disables discovery. */
export interface LocalPluginsDirOption {
  dir?: string | false;
  /** Project root. Read at `load` time so it can be set after construction. */
  root?: string;
}

const { virtual: LOCAL_PLUGINS_VIRTUAL, resolved: RESOLVED_LOCAL_PLUGINS } = createVirtualModule(
  "virtual:gwen/local-plugins",
);

/**
 * Flat-scans `dir` for `.ts` and `.tsx` plugin source files.
 * Excludes test files (`*.test.ts`, `*.test.tsx`) and type declarations (`*.d.ts`).
 * Does NOT recurse — only direct children of `dir` are returned.
 * Returns files in alphabetical order.
 *
 * @param dir - Absolute path to the plugins directory.
 * @returns Sorted array of absolute file paths.
 *
 * @internal Exported for unit tests.
 *
 * @example
 * ```ts
 * scanLocalPluginFiles('/project/src/plugins')
 * // => ['/project/src/plugins/audio.ts', '/project/src/plugins/input.ts']
 * ```
 */
export function scanLocalPluginFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const result: string[] = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) continue;
    if (
      (entry.endsWith(".ts") || entry.endsWith(".tsx")) &&
      !entry.endsWith(".test.ts") &&
      !entry.endsWith(".test.tsx") &&
      !entry.endsWith(".d.ts")
    ) {
      result.push(full);
    }
  }
  return result;
}

/**
 * Generates the `virtual:gwen/local-plugins` module source.
 * Each plugin file becomes a named import; `plugins` is exported as an array
 * of factory references — the framework calls each factory with no arguments
 * to obtain a plugin instance.
 *
 * @param files - Absolute paths to local plugin source files.
 * @returns ESM module source string.
 *
 * @internal Exported for unit tests.
 *
 * @example
 * ```ts
 * generateLocalPluginsModule(['/project/src/plugins/audio.ts']);
 * // => "import _p0 from '/project/src/plugins/audio.ts'\nexport const plugins = [_p0];\n"
 * ```
 */
export function generateLocalPluginsModule(files: string[]): string {
  if (files.length === 0) return "export const plugins = [];\n";
  const imports = files.map((f, i) => `import _p${i} from '${f}'`).join("\n");
  const entries = files.map((_, i) => `_p${i}`).join(", ");
  return `${imports}\nexport const plugins = [${entries}];\n`;
}

/**
 * GWEN sub-plugin for local plugin auto-discovery.
 *
 * Provides `virtual:gwen/local-plugins` with eager imports for all `.ts` files
 * found directly inside `src/plugins/` (flat scan — no subdirectories).
 * A file added or removed inside the plugins directory invalidates the virtual
 * module and tells the page. The page update of an edit is left to Vite.
 *
 * Disabled (no-op) if `options.localPlugins` is `false`.
 *
 * @param options - Top-level GWEN Vite plugin options.
 * @returns Vite plugin instance.
 */
export function gwenLocalPluginsPlugin(options: GwenViteOptions & LocalPluginsDirOption): Plugin {
  if (options.localPlugins === false) {
    return { name: "gwen:local-plugins" };
  }

  const opts = options.localPlugins;
  const hmrEnabled = opts?.hmr !== false;
  let root = process.cwd();

  function scannerRoot(): string {
    return options.root ?? root;
  }

  function selectedDir(): string | false {
    if (options.dir !== undefined) return options.dir;
    return opts?.dir ?? "src/plugins";
  }

  return {
    name: "gwen:local-plugins",

    configResolved(config) {
      root = config.root;
    },

    resolveId(id) {
      if (id === LOCAL_PLUGINS_VIRTUAL) return RESOLVED_LOCAL_PLUGINS;
    },

    load(id) {
      if (id !== RESOLVED_LOCAL_PLUGINS) return;
      const dir = selectedDir();
      if (dir === false) return "export const plugins = [];\n";
      return generateLocalPluginsModule(scanLocalPluginFiles(resolve(scannerRoot(), dir)));
    },

    configureServer(server) {
      if (!hmrEnabled) return;
      bindServerDisposal(server, (disposer) => {
        disposer.add(
          watchFileList(server, {
            dir: () => {
              const dir = selectedDir();
              return dir === false ? false : resolve(scannerRoot(), dir);
            },
            virtual: RESOLVED_LOCAL_PLUGINS,
          }),
        );
        // `VITE:MODULE_NOT_LISTED` reads these files: each cached importer is judged again.
        disposer.add(
          listen(server, ["add", "change", "unlink"], (_event, file) => {
            const dir = selectedDir();
            if (dir === false || !underDir(resolve(scannerRoot(), dir), file)) return;
            for (const { moduleGraph } of Object.values(server.environments)) {
              moduleGraph.invalidateAll();
            }
          }),
        );
      });
    },
  };
}
