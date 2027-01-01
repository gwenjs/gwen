/**
 * @gwenjs/vite — Vite plugin for GWEN projects.
 * Injects `gwen-manifest.json`, resolves the virtual entry, and scans `src/scenes`.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { mergeConfig, type ConfigEnv, type Plugin } from "vite";
import { writeScenesDts } from "@gwenjs/app";
import { resolveGwenConfig, GwenApp, type ResolvedGwenConfig } from "@gwenjs/app/resolve";
import type { GwenFeaturesConfig } from "@gwenjs/schema";
import type { AutoImport, ViteUserConfig } from "@gwenjs/kit";
import {
  gwenLocalPluginsPlugin,
  gwenAutoImportsPlugin,
  gwenHooksPlugin,
  gwenReleasePlugins,
  gwenEngineEntryPlugin,
  gwenWasmModulesDtsPlugin,
} from "./plugins/index.js";
import { withDebug, type GwenDebugOption } from "./debug-option.js";
import { definerCheckPlugin, scanOptions } from "./definer-check.js";
import { entryModuleId, GWEN_ENTRY_ID, withEntryTag } from "./entry-tag.js";
import { ViteErrorCodes } from "./errors.generated.js";
import { atGameRoot, gameFolder, movedRootPlugin, type GameRootApi } from "./game-root.js";
import {
  bindServerDisposal,
  listen,
  queueReload,
  shownPath,
  underDir,
  watchRestart,
} from "./hmr/server.js";
import { gwenFeaturesPlugin } from "./plugins/features.js";
import { gwenHmrPlugin } from "./plugins/hmr.js";
import { createLoadSwap, resolvedAtSwap, heldStart } from "./load-state.js";
import { pluginSrcPlugin, rootPlugins, type RootedPlugins } from "./plugin-src.js";
import { createProjectPlugins, isMissingConfig, type RootOption } from "./project-plugins.js";
import type { LocalPluginsDirOption } from "./plugins/local-plugins.js";
import type { GwenOptimizerUserOptions } from "./types.js";
import {
  generateEntryModule,
  generateScenesModule,
  fileAddress,
  toRootRelative,
  wasmFactorySpecifier,
  type EntryProfile,
} from "./entry-gen.js";
import { resolveMainScene, scanScenes, type SceneInfo } from "./scanners/index.js";
import { reloadFailed, sayRestartLine } from "./restart-line.js";
import { optimizerSetup } from "./pipeline/registry.js";
import { createTransformPipeline } from "./pipeline/transform-pipeline.js";
import { entryIds } from "./plugins/engine-entry.js";
import { prebundleExternals, prebundlePlugin, providerIncludes } from "./provider-prebundle.js";
import { createConstantCalls } from "./transforms/constant-calls.js";
import { createVariantGuard, installedBy } from "./transforms/variant-guard.js";
import { coversCore, enginePluginPackages } from "./ssr-no-external.js";

// ── Types ─────────────────────────────────────────────────────────────────────
export type { CoreVariant } from "./core-variant.generated";

export interface GwenPluginOptions extends GwenDebugOption, RootOption {
  /**
   * Path to the gwen-manifest.json manifest.
   * If provided, its contents are injected as `__GWEN_MANIFEST__`.
   */
  manifestPath?: string;

  /**
   * Same type as `GwenViteOptions.optimizer`. Given, it wins whole over `optimizer` of
   * `gwen.config.ts`: the two are never merged. Not given, the config decides, and a saved
   * config acts after the restart of the dev server.
   * Neither: on.
   *
   * On, `gwen:query-hoist` runs among the built-in units and `gwen:hoist-chunk-columns` after
   * them. `false` removes both and keeps every other unit. `{ debug: true }` keeps it on and
   * also logs each skipped loop.
   *
   * @default true
   */
  optimizer?: boolean | GwenOptimizerUserOptions;

  /**
   * Optional engine features. Absent: the build keeps a feature when a module it bundles uses it.
   * `true` keeps it, `false` leaves it out. The dev server defines only the values set here.
   */
  features?: GwenFeaturesConfig;
}

// ── Virtual module IDs ────────────────────────────────────────────────────────

const VIRTUAL_MANIFEST_ID = "virtual:gwen-manifest";
const RESOLVED_VIRTUAL_MANIFEST = "\0" + VIRTUAL_MANIFEST_ID;

// /@gwenjs/gwen- prefix — resolved as real HTTP path by browser, intercepted by resolveId
// before Vite looks on disk. Pattern identical to /@vite/ and /@fs/ used by Vite itself.
const GWEN_SCENES_ID = "/@gwenjs/gwen-scenes";
const RESOLVED_ENTRY = "\0/@gwenjs/gwen-entry";
const RESOLVED_SCENES = "\0/@gwenjs/gwen-scenes";
/** A file inside the @gwenjs/app package: the importer for the framework provider rows. */
const APP_PACKAGE_JSON = createRequire(import.meta.url).resolve("@gwenjs/app/package.json");

// ── Plugin principal ──────────────────────────────────────────────────────────

/** Logged when an SSR build's `ssr.noExternal` covers `@gwenjs/core`: the server then cannot find its `wasm/` directory. */
const SSR_NO_EXTERNAL_WARNING =
  "[gwen-vite] ssr.noExternal covers @gwenjs/core: the bundled server will not find the packaged wasm/ directory of @gwenjs/core (CORE:WASM_LOAD_ERROR). Keep @gwenjs/core external.";

/** Adapts Vite's `mergeConfig` to `ViteUserConfig`. */
const deepMergeVite = (config: ViteUserConfig, patch: Partial<ViteUserConfig>): ViteUserConfig =>
  mergeConfig(config, patch);

function wireConfigHooks(app: GwenApp, hooks: ResolvedGwenConfig["hooks"]): void {
  if (hooks === undefined) return;
  app.buildHooks.addHooks(hooks);
}

// boundary: app VitePlugin is not vite's Plugin #77
function isVitePlugin(candidate: unknown): candidate is Plugin {
  if (typeof candidate !== "object" || candidate === null) return false;
  return "name" in candidate && typeof candidate.name === "string";
}

type SceneState = ReturnType<typeof sceneStateOf>;

/** `code` holds the imports and registrations: a scene that changes its export form shows there. */
function sceneStateOf(
  scenes: readonly SceneInfo[],
  fromConfig: string | undefined,
  baseline: boolean,
) {
  const names = scenes.map((scene) => scene.sceneName).sort();
  const code = generateScenesModule([...scenes], undefined);
  if (!baseline) return { names, code, main: resolveMainScene(scenes, fromConfig) };
  try {
    return { names, code, main: resolveMainScene(scenes, fromConfig) };
  } catch {
    return { names, code, main: undefined };
  }
}

function sameScenes(a: SceneState, b: SceneState): boolean {
  return a.code === b.code && a.main === b.main && a.names.join("\0") === b.names.join("\0");
}

function sceneReason(before: SceneState | undefined, after: SceneState): string {
  const old = before?.names ?? [];
  const added = after.names.filter((name) => !old.includes(name));
  const removed = old.filter((name) => !after.names.includes(name));
  if (added.length === 0 && removed.length === 0 && before?.main !== after.main) {
    return `the main scene changed from "${before?.main ?? ""}" to "${after.main ?? ""}"`;
  }
  const parts = [
    ...added.map((name) => `added "${name}"`),
    ...removed.map((name) => `removed "${name}"`),
  ];
  if (parts.length === 0) parts.push("a scene changed its export");
  return `the scene set changed: ${parts.join(", ")}`;
}

export function gwen(options: GwenPluginOptions = {}): Plugin[] {
  const { manifestPath } = options;

  // The folder of the game, then the root of Vite, which `vite.root` of `gwen.config.ts` moves.
  let projectRoot = process.cwd();
  let viteRoot = projectRoot;
  /** The folder of the game of the resolution that runs: `projectRoot` waits for the swap. */
  let loading = projectRoot;
  /** That folder as written: `gwen.config.ts` is read in it. */
  let written = projectRoot;
  let entryProfile: EntryProfile = "release";
  let _rooted: RootedPlugins | undefined;
  let _resolved: ResolvedGwenConfig | undefined;
  let _app: GwenApp | undefined;
  // The three above serve requests. The hooks that prepare a server read `_next`, ahead of them.
  let _next:
    | {
        readonly rooted: RootedPlugins;
        readonly app: GwenApp;
        /** The same load for another root of Vite: the addresses start from it. */
        readonly rootedFor: (viteRoot: string) => RootedPlugins;
      }
    | undefined;
  const swap = createLoadSwap();
  let _loadPromise: Promise<void> | undefined;
  let _sceneState: SceneState | undefined;
  let _generation = 0;
  const localPluginsScan: LocalPluginsDirOption = {};
  const _sharedAutoImports: AutoImport[] = [];
  // The option alone until a load reads `gwen.config.ts`.
  const pipeline = createTransformPipeline({
    ...optimizerSetup(options.optimizer),
    autoImports: _sharedAutoImports,
  });

  function loadManifest(): string {
    if (manifestPath && fs.existsSync(manifestPath)) {
      return fs.readFileSync(manifestPath, "utf-8");
    }
    // Try common locations
    for (const loc of ["dist/gwen-manifest.json", "gwen-manifest.json"]) {
      const p = path.resolve(projectRoot, loc);
      if (fs.existsSync(p)) return fs.readFileSync(p, "utf-8");
    }
    return JSON.stringify({ version: "0.1.0", plugins: [], engine: {} });
  }

  function _loadModules(root: string): Promise<void> {
    return (_loadPromise ??= loadResolved(root).catch(reloadFailed(loading)));
  }

  /** The scenes of the game, each with its address for the root of Vite. */
  function readScenes(): SceneInfo[] {
    return scanScenes(projectRoot, scanOptions(_sharedAutoImports, _app)).map((scene) => ({
      ...scene,
      relPath: fileAddress(path.join(projectRoot, scene.relPath), viteRoot),
    }));
  }

  async function loadResolved(root: string): Promise<void> {
    // Read before the increment, itself before the await: first load native, a retry fresh.
    const fresh = _generation > 0;
    _generation += 1;
    const gwenConfig = withDebug(await resolveGwenConfig(root, { fresh }), options.debug);
    // The option of `gwen()` wins whole over the key of `gwen.config.ts`, as `debug` does.
    const optimizer = options.optimizer ?? gwenConfig.optimizer;
    const app = new GwenApp();
    wireConfigHooks(app, gwenConfig.hooks);

    await app.setupModules(gwenConfig, { root });
    // Only a load that passed its modules opens `register()` again.
    if (fresh) pipeline.rearm();
    for (const transform of app.sourceTransforms) {
      pipeline.api.registerKit(transform);
    }
    pipeline.api.register(
      createVariantGuard({
        root,
        variant: gwenConfig.engine.variant,
        ...installedBy(gwenConfig, app, APP_PACKAGE_JSON, () => _underVitest),
      }),
    );
    const { debug } = gwenConfig.engine;
    const constants = createConstantCalls(app.constantCalls, debug, (line) => pipeline.info(line));
    if (constants !== null) pipeline.api.register(constants);
    const rootedFor = (vite: string): RootedPlugins => rootPlugins(loading, gwenConfig, app, vite);
    const rooted = rootedFor(loading);
    _next = { rooted, app, rootedFor };
    _moduleVitePlugins.length = 0;
    for (const plugin of app.vitePlugins) {
      const candidate: unknown = plugin;
      if (isVitePlugin(candidate)) _moduleVitePlugins.push(candidate);
    }
    // In one turn, once the new server passed: a refused restart keeps the previous values.
    swap.take(() => {
      _rooted = rooted;
      _resolved = rooted.config;
      _app = app;
      _sceneState = undefined;
      localPluginsScan.dir = gwenConfig.localPluginsDir ?? "src/plugins";
      _sharedAutoImports.splice(0, _sharedAutoImports.length, ...app.autoImports);
      pipeline.reconfigure({ ...optimizerSetup(optimizer), definers: app.definers });
    });
  }

  const _moduleVitePlugins: Plugin[] = [];
  let _underVitest = false;
  /** Release and dev factory of the resolved core build: the only ones the project loads. */
  function prebundleExclude(): string[] {
    const build = _next?.rooted.config.engine.variant ?? "light";
    return [wasmFactorySpecifier(build, "release"), wasmFactorySpecifier(build, "dev")];
  }

  const mainPlugin = {
    name: "gwen",
    enforce: "pre",
    // Internal: `gameRoot()` reads it.
    api: { gameRoot: () => loading } satisfies GameRootApi,

    async config(userConfig: { root?: string }, env?: ConfigEnv) {
      const root = path.resolve(userConfig.root ?? process.cwd());
      loading = gameFolder((written = root));
      // The list of plugins has just been loaded from this folder: it is the same load, so that
      // `gwen.config.ts`, each `setup` and each extender run once.
      const listed = project.reuse(root, userConfig, env);
      if (listed === undefined) dropLoad();
      swap.take(() => (projectRoot = viteRoot = loading));
      if (listed !== undefined) return listed;
      await _loadModules(root);
      const base = {
        // Set here, not by `gwen:features`: the modules have resolved the variant by now.
        define: { __GWEN_POSE3D__: String(_next?.rooted.config.engine.variant !== "physics2d") },
        ssr: {
          noExternal: enginePluginPackages(
            root,
            entryIds(_next?.app.contractLinks, _next?.app.contractClashes.keys()),
          ),
        },
        plugins: _moduleVitePlugins.length > 0 ? _moduleVitePlugins : undefined,
        optimizeDeps: {
          include: [
            "@gwenjs/core",
            "@gwenjs/core/system",
            "@gwenjs/core/actor",
            "@gwenjs/core/scene",
            "@gwenjs/core/zone",
            "@gwenjs/core/store",
            "@gwenjs/core/bootstrap",
            "@gwenjs/core/hmr",
            "@gwenjs/core/system/module",
            "@gwenjs/core/actor/module",
            "@gwenjs/core/scene/module",
            "@gwenjs/core/tween/module",
            "@gwenjs/core > @gwenjs/kit",
            ...providerIncludes(_next?.app, root),
          ],
          exclude: prebundleExclude(),
          // A linked plugin can sit next to a tsconfig that maps `#gwen/<x>` to the core source.
          // Kept as an import, `#gwen/<x>` or a linked declared package is not bundled again.
          rolldownOptions: { external: prebundleExternals(_next?.app, root) },
        },
        resolve: {
          dedupe: ["@gwenjs/core", "@gwenjs/kit"],
        },
      };
      return project.take(root, _next?.app.resolveViteConfig(base, deepMergeVite) ?? base);
    },

    configResolved(config) {
      const next = _next;
      // `gwen.config.ts` can set `resolve.preserveSymlinks`: Vite knows it here.
      loading = gameFolder(written, config.resolve?.preserveSymlinks);
      const rooted = next?.rootedFor(config.root);
      _underVitest = config.plugins?.some(({ name }) => name === "vitest:mocks") === true;
      // Said of the config that runs: a refused restart warns of nothing.
      swap.take(() => {
        projectRoot = loading;
        viteRoot = config.root;
        if (rooted !== undefined) {
          _rooted = rooted;
          _resolved = rooted.config;
        }
        project.report(config.logger, next?.app.replacedLists, next?.app.packageIssues);
      });
      // The command picks the core build, not the mode: `vite build --mode development` stays release.
      entryProfile = config.command === "serve" ? "dev" : "release";
      if (config.build.ssr && coversCore(config.ssr.noExternal, config.ssr.external)) {
        config.logger.warn(SSR_NO_EXTERNAL_WARNING);
      }
    },
    async buildStart() {
      // Fallback when `config` did not run. `config` registers the kit transforms and the variant
      // guard: this `buildStart` runs after the pipeline froze, so the registration always throws.
      // A server that serves loads nothing here: after a refused restart the memo is the refusal.
      if (_resolved === undefined) await _loadModules(projectRoot);
      swap.hold(() => {
        const scenes = readScenes();
        writeScenesDts(
          projectRoot,
          scenes.map((scene) => scene.sceneName),
        );
        _sceneState = sceneStateOf(scenes, _resolved?.mainScene, true);
      });
    },

    // ── Virtual module resolution ──────────────────────────────────────
    resolveId(id, importer) {
      if (id === VIRTUAL_MANIFEST_ID) return RESOLVED_VIRTUAL_MANIFEST;
      if (id === GWEN_ENTRY_ID) return entryModuleId(this.environment, importer, viteRoot);
      if (id === GWEN_SCENES_ID) return RESOLVED_SCENES;
      // A framework provider is inserted by the build, so the project root does not list it.
      // Resolve its `src` from @gwenjs/app, which depends on it.
      if (importer === RESOLVED_ENTRY && _app?.frameworkProviderSources.has(id) === true) {
        return this.resolve(id, APP_PACKAGE_JSON, { skipSelf: true });
      }
      return null;
    },

    load(id) {
      if (id === RESOLVED_VIRTUAL_MANIFEST) {
        const manifest = loadManifest();
        return `export default ${manifest};`;
      }

      const render = (): string | null => {
        if (_resolved === undefined) return null;

        if (id === RESOLVED_ENTRY) {
          const hasScenesDir = fs.existsSync(path.join(projectRoot, "src", "scenes"));
          const cssFiles = (_resolved.globalCss ?? []).map((file) =>
            toRootRelative(file, projectRoot, viteRoot),
          );
          return generateEntryModule(
            hasScenesDir,
            _rooted?.declarations,
            cssFiles,
            _resolved,
            entryProfile,
            _rooted?.bootstrap,
          );
        }

        if (id === RESOLVED_SCENES) {
          const scenes = readScenes();
          return generateScenesModule(scenes, resolveMainScene(scenes, _resolved.mainScene));
        }

        return null;
      };

      const gwenVirtual = id === RESOLVED_ENTRY || id === RESOLVED_SCENES;
      // Entry and scenes re-await the memoized load so a
      // failed config() rejects with the original error (D-V4a-3).
      if (gwenVirtual && _resolved === undefined) {
        return (async () => {
          await _loadModules(projectRoot);
          return render();
        })();
      }
      return render();
    },

    // ── Inject entry script into served HTML ────────────────────────────
    // `pre`: Vite reads the scripts of the page after this hook. In a build it then bundles the
    // tag, in dev it puts `base` on it. Later, a build with no tag has no game, and a built page
    // with a tag asks for a file that is not there.
    transformIndexHtml: {
      order: "pre",
      // A later `pre` hook can add the same address: the two tags are one module.
      handler: withEntryTag,
    },

    // Empty list for gwen.config.ts only: stops Vite's own reload. The watcher restarts.
    hotUpdate(options: { file: string }) {
      if (path.resolve(options.file) !== path.resolve(projectRoot, "gwen.config.ts")) return;
      return [];
    },

    // ── HMR: invalidate modules when src/scenes/ changes ─────────────────
    configureServer(devServer) {
      bindServerDisposal(sayRestartLine(loading, devServer), (disposer) => {
        // Watcher on src/scenes/ to invalidate modules
        const scenesDir = path.join(loading, "src", "scenes");
        if (fs.existsSync(scenesDir)) {
          // Register scenesDir with Vite's Chokidar instance for reliable cross-platform watching
          devServer.watcher.add(scenesDir);
          disposer.add(
            listen(devServer, ["change", "add", "unlink"], (_event, filePath) => {
              if (!filePath.startsWith(scenesDir + path.sep)) return;
              try {
                const scenes = readScenes();
                const after = sceneStateOf(scenes, _resolved?.mainScene, false);
                const before = _sceneState;
                if (before !== undefined && sameScenes(before, after)) return;
                writeScenesDts(projectRoot, after.names);
                _sceneState = after;
                const mod = devServer.moduleGraph.getModuleById(RESOLVED_SCENES);
                if (mod) devServer.moduleGraph.invalidateModule(mod);
                const entryMod = devServer.moduleGraph.getModuleById(RESOLVED_ENTRY);
                if (entryMod) devServer.moduleGraph.invalidateModule(entryMod);
                queueReload(devServer, {
                  code: ViteErrorCodes.HMR_SCENE_SET_CHANGED,
                  file: shownPath(projectRoot, filePath),
                  reason: sceneReason(before, after),
                });
              } catch (caught) {
                const message = caught instanceof Error ? caught.message : String(caught);
                devServer.config.logger.error(message);
              }
            }),
          );
        }

        // The config and the local modules are read once per server: a change restarts it.
        disposer.add(
          watchRestart(devServer, {
            match: (file) => path.resolve(file) === path.resolve(projectRoot, "gwen.config.ts"),
            code: ViteErrorCodes.HMR_CONFIG_CHANGED,
          }),
        );
        disposer.add(
          watchRestart(devServer, {
            match: (file) => {
              const dir = _resolved?.localModulesDir;
              if (dir === false) return false;
              return underDir(path.resolve(projectRoot, dir ?? "src/modules"), file);
            },
            code: ViteErrorCodes.HMR_MODULE_CHANGED,
          }),
        );
      });

      // Generated HTML when the project has no index.html.
      // Isolation is optional. Users set Vite server.headers and preview.headers.
      devServer.middlewares.use((req, res, next) => {
        // Serve .gwen/index.html (file prepared by CLI). A query string asks for the same page,
        // except `?html-proxy`: Vite's own request for an inline script or style of a page.
        // This runs before Vite takes the base off the URL: the resolved one, never the option.
        const { base, env } = devServer.config;
        // The base Vite prints: `base`, with no trailing slash when the option has none.
        const printed: unknown = env["BASE_URL"];
        const [pathname = "", ...query] = (req.url ?? "").split("?");
        if (
          (pathname === base || pathname === printed || pathname === `${base}index.html`) &&
          !new URLSearchParams(query.join("?")).has("html-proxy") &&
          !fs.existsSync(path.join(devServer.config.root, "index.html"))
        ) {
          const gwenHtmlPath = path.join(projectRoot, ".gwen", "index.html");

          // Fallback minimal in case `gwen prepare` hasn't finished yet
          // Its head is the head of the page `gwen init` writes. A layer, so any rule of the
          // game wins; `100%` and not `100vh`, taller than a phone screen with its address bar.
          let raw = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      @layer gwen {
        html,
        body {
          margin: 0;
          height: 100%;
        }
      }
    </style>
  </head>
  <body>
    <script type="module" src="/@gwenjs/gwen-entry"></script>
  </body>
</html>
`;
          if (fs.existsSync(gwenHtmlPath)) {
            raw = fs.readFileSync(gwenHtmlPath, "utf-8");
          }

          // Go through Vite pipeline: inject HMR client + transformIndexHtml hooks
          // Vite reads this path without the base, and adds the base to the addresses of the page.
          const pagePath = pathname === printed ? "/" : pathname.slice(base.length - 1);
          devServer
            .transformIndexHtml(pagePath, raw, req.originalUrl)
            .then((html) => {
              res.setHeader("Content-Type", "text/html; charset=utf-8");
              res.end(html);
            })
            .catch(next);
          return;
        }

        next();
      });
      // Vite calls it once every `configureServer` passed: the new state takes its place.
      return swap.passed(devServer);
    },

    // ── Production build: emit the manifest ──────────────────────────────
    generateBundle() {
      // Manifest
      const manifest = loadManifest();
      this.emitFile({
        type: "asset",
        fileName: "gwen-manifest.json",
        source: manifest,
      });
    },
  } satisfies Plugin;

  // A restart reuses this closure: drop the memo and what a refused load left, keep the live state.
  function dropLoad(): void {
    _loadPromise = undefined;
    swap.drop();
  }

  const project = createProjectPlugins({
    root: options.root,
    async load(root) {
      const generation = _generation;
      return mainPlugin.config({ root }).catch((error: unknown) => {
        // A folder with no config loads nothing: the next load is still the first one.
        if (isMissingConfig(error)) _generation = generation;
        throw error;
      });
    },
  });

  const featuresPlugin = gwenFeaturesPlugin(
    () => ({ ..._next?.rooted.config.features, ...options.features }),
    undefined,
    () => _next?.app.features.list(),
    () => loading,
    () => _next?.app.definers,
    () => _next?.rooted.config.engine.debug,
  );

  return [
    mainPlugin,
    movedRootPlugin(mainPlugin.api.gameRoot, () => _next?.rooted.config),
    resolvedAtSwap(featuresPlugin, swap),
    heldStart(atGameRoot(pipeline), swap),
    resolvedAtSwap(
      gwenHmrPlugin(pipeline.api, {}, { variant: () => _next?.rooted.config.engine.variant, swap }),
      swap,
    ),
    gwenEngineEntryPlugin(
      () => _app?.contractLinks,
      () => _app?.contractClashes,
    ),
    prebundlePlugin(
      () => _next?.app,
      () => _next?.rooted,
      mainPlugin.api.gameRoot,
      swap,
    ),
    ...gwenReleasePlugins(),
    heldStart(gwenAutoImportsPlugin({ autoImports: _sharedAutoImports }), swap),
    heldStart(gwenHooksPlugin({ autoImports: _sharedAutoImports }), swap),
    definerCheckPlugin(() => _next?.app, mainPlugin.api.gameRoot),
    gwenLocalPluginsPlugin(localPluginsScan),
    heldStart(
      gwenWasmModulesDtsPlugin({
        dirs: () => [_resolved?.localPluginsDir, _resolved?.localModulesDir],
      }),
      swap,
    ),
    pluginSrcPlugin(() => _rooted, featuresPlugin.api),
    // Last: the plugins of the project come after those of GWEN, as if written after `gwen()`.
    project.item,
  ];
}

// Default export for CommonJS compatibility
export default gwen;

// RFC-006: New sub-plugin architecture
export { gwenVitePlugin, type GwenDevStripReport } from "./plugins/index.js";
export type { GwenViteOptions, ActorPluginOptions } from "./types.js";

export { ViteErrorCodes } from "./errors.generated.js";
export { engineEntryAliases } from "./engine-entry-aliases.js";
export { gwenLibrary } from "./library.js";
