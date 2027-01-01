/**
 * @file RFC-004 — GwenApp orchestrator class
 *
 * GwenApp collects registrations from modules (plugins, auto-imports,
 * Vite plugins) and fires build-time hooks via `hookable`.
 *
 * @internal — not part of the public API surface. Use `@gwenjs/app` exports.
 */

import { GwenError, type GwenPlugin, type PluginDeclaration } from "@gwenjs/schema";
import { type AutoImport, type VitePlugin, type ViteUserConfig } from "@gwenjs/kit";
import {
  type GwenBuildHooks,
  type GwenKit,
  type AnyGwenModule,
  type GwenSourceTransform,
  type GwenConstantCall,
  type GwenDefiner,
} from "@gwenjs/kit/module";
import { createHooks } from "hookable";
import { mkdirSync } from "node:fs";
import { GWEN_ENV_DTS } from "./env-dts.js";
import { writeIfChanged, writeScenesDts } from "./scenes-dts.js";
import { generateAutoImportsDts, generateDefaultModulesDts } from "./types-files";
import { generateContractsDts } from "./contract-types";
import { resolve, join } from "node:path";
import { readConfigFile, type ResolvedGwenConfig } from "./config";
import { defaultCoreBuild, type CoreBuildResolution } from "./core-build";
import { GwenAppConfigError } from "./config-error";
import { checkPluginDeclaration, storedPluginDeclaration } from "./plugin-declaration";
import { BOOTSTRAP_PLUGIN_NAMES } from "./default-modules";
import { AppErrorCodes, causeText } from "./error-codes";
import { FRAMEWORK_PROVIDERS, type FrameworkProviderTable } from "./framework-providers";
import {
  engineServiceKeys,
  insertFrameworkProviders,
  type OwnedDeclaration,
} from "./provider-resolution";
import { isRecord, quotedTransformName, isTransformName } from "./kit-validators";
import { registeredOwner, sourceTransformInvalid } from "./kit-validators";
import { sourceTransformDuplicate, checkVitePlugin } from "./kit-validators";
import { freezeResolved } from "./config-freeze";
import type { ContractClash } from "./contracts";
import { loadConfigEntries } from "./module-entry-value";
import { installedModules, type InstalledModule } from "./module-graph";
import { inspectProject, readProject, type ProjectInspection } from "./module-inspect";
import { PackageGate } from "./package-gate";
import type { PackageIssue } from "./package-issues";
import { generateGwenTsConfig } from "./gwen-dir";
import type { ReplacedList } from "./module-conflicts";
import { FeatureRegistry } from "./features";
import type { GwenModuleEntry } from "./types";
import type { DefinerPlace } from "./definers";

// ─── GwenApp ──────────────────────────────────────────────────────────────────

/**
 * Internal orchestrator that runs module setup and accumulates build-time
 * registrations (plugins, auto-imports, Vite extensions).
 *
 * Instantiate once per build and call {@link GwenApp.setupModules} to process
 * the project configuration.
 *
 * @internal
 *
 * @example
 * ```typescript
 * const app = new GwenApp()
 * await app.setupModules(resolvedConfig)
 * const viteConfig = app.resolveViteConfig({ root: './src' })
 * ```
 */
export class GwenApp {
  private readonly _autoImports: AutoImport[] = [];
  private readonly _vitePlugins: VitePlugin[] = [];
  private readonly _sourceTransforms: GwenSourceTransform[] = [];
  private readonly _sourceTransformOwners: string[] = [];
  private readonly _viteConfigExtenders: Array<(c: ViteUserConfig) => Partial<ViteUserConfig>> = [];
  /** Collected path-based plugin declarations (used by @gwenjs/vite for static imports). */
  private _pluginDeclarations: PluginDeclaration[] = [];
  /** `gwen:viewports` and `gwen:screen`, which the entry installs before the `plugins` of the config. */
  private _bootstrapDeclarations: PluginDeclaration[] = [];
  /** Core build picked from the modules by the last {@link setupModules}. */
  private _coreBuild: CoreBuildResolution = defaultCoreBuild();
  /** `meta.name` of the module that registered each declaration, same index. */
  private _pluginDeclarationOwners: string[] = [];
  private _defaultModuleNames: ReadonlySet<string> = new Set();
  private _contractLinks: ReadonlyMap<string, string> = new Map();
  private _contractClashes: ReadonlyMap<string, ContractClash> = new Map();
  private _modules: readonly InstalledModule[] = [];
  private _optionalSlots: ProjectInspection["optionalSlots"] = [];
  private _replacedLists: readonly ReplacedList[] = [];
  private _constantCalls: readonly GwenConstantCall[] = [];
  /** @internal For `@gwenjs/vite`: {@link GwenApp.definers}, each with its module. */
  definerPlaces: readonly DefinerPlace[] = [];
  /** @internal For `@gwenjs/vite`: the config file of the last setup, `""` for a config of no file. */
  configFile = "";
  private readonly _providers: FrameworkProviderTable;
  private readonly _packages = new PackageGate();

  /**
   * @param options.providers - Framework provider table. Defaults to {@link FRAMEWORK_PROVIDERS}.
   */
  constructor(options: { providers?: FrameworkProviderTable } = {}) {
    this._providers = options.providers ?? FRAMEWORK_PROVIDERS;
  }

  /**
   * Build-time hook bus. Subscribe with `app.buildHooks.hook(event, fn)` or
   * call hooks with `app.buildHooks.callHook(event, ...args)`.
   */
  readonly buildHooks = createHooks<GwenBuildHooks>();

  // ── Getters (defensive copies) ──────────────────────────────────────────────

  /**
   * Returns the plugin instances GwenApp installs itself: none. Modules register declarations,
   * not instances, and the entry installs `gwen:viewports` and `gwen:screen` from
   * {@link GwenApp.bootstrapDeclarations}.
   * Each call returns a fresh array — safe to mutate.
   */
  get plugins(): GwenPlugin[] {
    return [];
  }

  /**
   * Returns the declarations named `gwen:viewports` and `gwen:screen`, in setup order. The
   * generated entry installs them before the `plugins` of the config; every other declaration is
   * in {@link GwenApp.pluginDeclarations}. A second declaration with the same name replaces
   * the first. Each call returns a fresh array — safe to mutate.
   */
  get bootstrapDeclarations(): PluginDeclaration[] {
    return [...this._bootstrapDeclarations];
  }

  /**
   * The `src` of every framework provider row, plugins and services, of every bootstrap declaration
   * and of every declaration of a default module. The build resolves these specifiers from `@gwenjs/app`, not from the project root.
   * Each call returns a fresh set — safe to mutate.
   */
  get frameworkProviderSources(): ReadonlySet<string> {
    const rows = [
      ...Object.values(this._providers.plugins),
      ...Object.values(this._providers.services),
      ...this._bootstrapDeclarations,
      ...this._pluginDeclarations.filter((_, index) =>
        this._defaultModuleNames.has(this._pluginDeclarationOwners[index] ?? ""),
      ),
    ];
    return new Set(rows.map((row) => row.src));
  }

  /**
   * Returns the file behind each contract entry, by entry name: `visual` is the module of
   * `#gwen/visual`. A specifier of a package, or a path from the project root. Empty before
   * {@link setupModules}. Each call returns a fresh map.
   */
  get contractLinks(): ReadonlyMap<string, string> {
    return new Map(this._contractLinks);
  }

  /**
   * Returns, by entry name, what the import of an entry says when two modules implement it and
   * `contracts` chooses none. Such an entry is not in {@link contractLinks}. A fresh map each call.
   */
  get contractClashes(): ReadonlyMap<string, ContractClash> {
    return new Map(this._contractClashes);
  }

  /**
   * Returns each listed, local and brought module once, in setup order, with the options its
   * `setup` gets. Empty before {@link setupModules}. Each call returns a fresh array.
   */
  get modules(): readonly InstalledModule[] {
    return [...this._modules];
  }

  /**
   * Returns each slot of `optionalModule` that names its package, as `inspect` gives them. Empty
   * before {@link setupModules}. Each call returns a fresh array.
   */
  get optionalSlots(): ProjectInspection["optionalSlots"] {
    return [...this._optionalSlots];
  }

  /** The versions out of range of a copy the game named. Empty before setup. A fresh array. */
  get packageIssues(): PackageIssue[] {
    return this._packages.chosen;
  }

  /** For the build: the items of module lists that lists of the game drop. A fresh array. */
  get replacedLists(): readonly ReplacedList[] {
    return [...this._replacedLists];
  }

  /**
   * Returns a snapshot of all auto-import declarations registered by modules.
   * Each call returns a fresh array — safe to mutate.
   */
  get autoImports(): AutoImport[] {
    return [...this._autoImports];
  }

  /**
   * Returns a snapshot of all Vite plugins registered by modules.
   * Each call returns a fresh array — safe to mutate.
   */
  get vitePlugins(): VitePlugin[] {
    return [...this._vitePlugins];
  }

  /**
   * Returns the source transforms registered by modules, in setup order.
   * Each call returns a fresh array. The transform objects keep their identity.
   */
  get sourceTransforms(): GwenSourceTransform[] {
    return [...this._sourceTransforms];
  }

  /**
   * Returns the `constantCalls` of every module that runs, in setup order. Empty before
   * {@link setupModules}. Each call returns a fresh array. The rules keep their identity.
   */
  get constantCalls(): GwenConstantCall[] {
    return [...this._constantCalls];
  }

  /**
   * Returns the `definers` of every module that runs, in setup order. Empty before
   * {@link setupModules}. Each call returns a fresh array. The definers keep their identity.
   */
  get definers(): GwenDefiner[] {
    return this.definerPlaces.map((each) => each.definer);
  }

  /**
   * Returns a snapshot of the plugin declarations registered by modules, in setup order, except
   * `gwen:viewports` and `gwen:screen` ({@link GwenApp.bootstrapDeclarations}).
   * Built-in scene and tween declarations come first, then config modules, then local
   * `src/modules` loaded through jiti after the config modules (`options.root` on
   * {@link setupModules}).
   * Each call returns a fresh array — safe to mutate.
   */
  get pluginDeclarations(): PluginDeclaration[] {
    return [...this._pluginDeclarations];
  }

  /**
   * Returns the core build picked from the modules by {@link setupModules}, and the
   * module declarations it comes from, in load order. Before module setup:
   * `light` with no declarations. Each call returns a fresh object.
   */
  get coreBuild(): CoreBuildResolution {
    return {
      build: this._coreBuild.build,
      declarations: this._coreBuild.declarations.map((entry) => ({ ...entry })),
    };
  }

  // ── setupModules ─────────────────────────────────────────────────────────────

  /**
   * Processes all modules listed in the resolved config, then local `src/modules`, with the
   * modules they bring, each one before the modules that bring it.
   *
   * For each config module entry, then each local file (loaded through jiti after
   * the config modules, from `options.root`):
   * 1. Takes each config module as it is, a module value.
   *    Loads each local file with jiti.
   * 2. Deep-merges user options with module defaults (user values win).
   * 3. Fires `module:before`, calls `mod.setup(options, kit)`, fires `module:done`.
   *
   * Hook firing order:
   * `build:before` → (`module:before` → `mod.setup` → `module:done`) × N → `build:done`
   *
   * @param config - Fully resolved project configuration.
   * @param options - `root` is the project root for local modules.
   *   Defaults to `process.cwd()`, same as {@link GwenApp.prepare}.
   *   `config.localModulesDir === false` disables local modules.
   *
   * @throws {GwenError} `KIT:MODULE_INVALID` when any field is invalid.
   *   `APP:MODULE_LOAD_FAILED` when the import of a local module or the `load` of an optional slot
   *   fails.
   *   A config entry that is not a module value never gets here: `resolveLoadedConfig` refuses it.
   *   `APP:PACKAGE_ISSUES` when a kit misses a peer or gets it wrong: no `setup` has run.
   *
   * @example
   * ```typescript
   * const app = new GwenApp()
   * await app.setupModules(config)
   * ```
   */
  async setupModules(config: ResolvedGwenConfig, options?: { root?: string }): Promise<void> {
    const project = await readProject(config, {
      root: options?.root ?? process.cwd(),
      providers: this._providers,
      packages: this._packages,
      features: this.features,
      entries: () => loadConfigEntries(config.modules ?? []),
      failed: this._packages.failed,
    });
    const { defaults, graph, prepared, picked, linked, constants, runs, issues } = project;
    this._defaultModuleNames = new Set(defaults.map((each) => each.name));
    if (issues.length > 0) throw new GwenAppConfigError(readConfigFile(config), issues);
    this._coreBuild = picked.resolution;
    this._contractLinks = linked.links;
    this._contractClashes = linked.clashes;
    this._constantCalls = constants.rules;
    this.definerPlaces = project.definers.places;
    this.configFile = readConfigFile(config);
    this._modules = installedModules(graph, runs);
    this._optionalSlots = graph.optional;
    this._replacedLists = graph.replaced;
    config.engine.variant = picked.resolution.build;

    await this.buildHooks.callHook("build:before");

    const view = freezeResolved(config);
    for (const run of prepared.builtIn) {
      await this.runSetup(view, run.mod, run.options, `Built-in module "${run.mod.meta.name}"`);
    }

    for (const run of prepared.users) {
      await this.runSetup(view, run.mod, run.options, `Module "${run.label}"`);
    }

    this.insertFrameworkProviders(config);

    // Apply the user's direct `vite` config extension last.
    if (config.vite) {
      this._viteConfigExtenders.push(() => config.vite as Partial<ViteUserConfig>); // boundary: the user vite config is an untyped record in GwenUserConfig
    }

    await this.buildHooks.callHook("build:done");
  }

  /**
   * Reads the project as {@link GwenApp.setupModules} does, with no `setup` and no change. It has
   * no throw but the one of a module's `validate`. `options.extra` entries are read as if
   * `config.modules` listed them last.
   */
  inspect(
    config: ResolvedGwenConfig,
    options: { root: string; extra?: readonly GwenModuleEntry[] },
  ): Promise<ProjectInspection> {
    return inspectProject(config, options, this._providers);
  }

  /** Installs the framework providers the declarations require, see `provider-resolution.ts`. */
  private insertFrameworkProviders(config: ResolvedGwenConfig): void {
    const installed: readonly { name?: string; provides?: readonly string[] }[] = [
      ...this._bootstrapDeclarations,
      ...(config.plugins ?? []),
    ];
    const entries: OwnedDeclaration[] = this._pluginDeclarations.map((declaration, index) => ({
      declaration,
      owner: this._pluginDeclarationOwners[index] ?? "",
    }));
    const resolved = insertFrameworkProviders(
      entries,
      {
        plugins: new Set(installed.flatMap((plugin) => plugin.name ?? [])),
        services: new Set([
          ...engineServiceKeys,
          ...installed.flatMap((plugin) => plugin.provides ?? []),
        ]),
      },
      this._providers,
    );
    this._pluginDeclarations = resolved.map((entry) => entry.declaration);
    this._pluginDeclarationOwners = resolved.map((entry) => entry.owner);
  }

  // ── prepare ──────────────────────────────────────────────────────────────────

  /**
   * Writes the `.gwen/` directory with all generated type declarations.
   *
   * Creates:
   * - `.gwen/types/auto-imports.d.ts` — global stubs for auto-imported composables
   * - `.gwen/types/env.d.ts` — `virtual:gwen/*` module types
   * - `.gwen/types/default-modules.d.ts` — loads the option types of the default modules
   *   (`tween`, `viewports`, `screen`)
   * - `.gwen/types/contracts.d.ts` — the types of the contract entries (`#gwen/<entry>`)
   * - `.gwen/types/scenes.d.ts` — `GwenSceneRegistry` for the given scene names
   * - `.gwen/tsconfig.json` — TypeScript project config referencing all generated types
   *
   * Idempotent: uses `writeIfChanged` so unchanged files are not rewritten
   * (prevents unnecessary TypeScript re-checks in watch mode).
   *
   * @param rootDir - Project root directory. Defaults to `process.cwd()`.
   * @param options.sceneNames - Scene names to emit. Omitted or empty writes an empty registry.
   *
   * @example
   * ```typescript
   * const app = new GwenApp()
   * await app.setupModules(config)
   * await app.prepare()
   * // → .gwen/types/auto-imports.d.ts written
   * ```
   */
  async prepare(
    rootDir: string = process.cwd(),
    options: { sceneNames?: readonly string[] } = {},
  ): Promise<void> {
    const gwenDir = resolve(rootDir, ".gwen");
    const typesDir = join(gwenDir, "types");

    mkdirSync(typesDir, { recursive: true });

    // 1. auto-imports.d.ts
    writeIfChanged(join(typesDir, "auto-imports.d.ts"), generateAutoImportsDts(this._autoImports));

    // 2. env.d.ts
    writeIfChanged(join(typesDir, "env.d.ts"), GWEN_ENV_DTS);
    writeIfChanged(join(typesDir, "default-modules.d.ts"), generateDefaultModulesDts());
    const entries = [...this._contractLinks.keys(), ...this._contractClashes.keys()];
    const contracts = generateContractsDts(entries);
    writeIfChanged(join(typesDir, "contracts.d.ts"), contracts);

    // 2bis. types/scenes.d.ts — empty registry when sceneNames is omitted
    writeScenesDts(rootDir, options.sceneNames ?? []);

    // 3. .gwen/tsconfig.json
    writeIfChanged(join(gwenDir, "tsconfig.json"), generateGwenTsConfig());
  }

  // ── resolveViteConfig ────────────────────────────────────────────────────────

  /**
   * Applies all Vite config extenders collected from modules (and the root
   * `vite` key in `gwen.config.ts`) on top of the provided base config.
   *
   * Extenders are applied in registration order (first registered, first applied).
   * Each extender receives the accumulated config from previous extenders.
   * The user `vite` key is already the last extender (`setupModules`).
   *
   * @param base - The starting Vite config (e.g. from `vite.config.ts`).
   * @param merge - Combines the accumulated config with one extender result.
   *   Defaults to a shallow spread. Pass Vite's `mergeConfig` for a deep merge.
   * @returns A new merged Vite config object.
   *
   * @example
   * ```typescript
   * const viteConfig = app.resolveViteConfig({ root: './src', plugins: [] })
   * ```
   */
  resolveViteConfig(
    base: ViteUserConfig,
    merge: (config: ViteUserConfig, patch: Partial<ViteUserConfig>) => ViteUserConfig = (
      config,
      patch,
    ) => ({ ...config, ...patch }),
  ): ViteUserConfig {
    return this._viteConfigExtenders.reduce((cfg, fn) => merge(cfg, fn(cfg)), base);
  }

  /**
   * The features the modules declare or need: `features.list()`, set by {@link GwenApp.setupModules}
   * and empty before. The unknown names `kit.useFeature` got fail `APP:CONFIG_INVALID` at `build:done`.
   */
  readonly features = new FeatureRegistry(this.buildHooks);

  // ── _createKit ───────────────────────────────────────────────────────────────

  /**
   * Constructs a {@link GwenKit} bound to this `GwenApp` instance.
   * Called once per module so each module gets a fresh kit reference
   * (while sharing the same underlying collections on `this`).
   *
   * @param resolved - Frozen config view exposed via `kit.options`.
   * @param moduleName - `meta.name` of the module that receives this kit.
   * @returns A GwenKit implementation.
   */
  private _createKit(resolved: Readonly<ResolvedGwenConfig>, moduleName: string): GwenKit {
    // Capture `this` as `app` to keep the closure readable.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const app = this;

    return {
      /**
       * Registers a plugin declaration. An instance, a factory, a non-string
       * `export`, an empty `src`, a malformed `name`, non-JSON options, or a malformed `requires` or `provides`
       * throw `APP:PLUGIN_NOT_DECLARATIVE`.
       * A `devOnly` other than `true` or `undefined` throws the same error.
       * `options: undefined` is stored like an absent `options`, and so is `optionsFrom: undefined`.
       * `options` together with `optionsFrom`, or an `optionsFrom` that is not a non-empty string
       * or a map of non-empty strings, throws the same error.
       */
      addPlugin(decl: PluginDeclaration): void {
        const stored = storedPluginDeclaration(
          checkPluginDeclaration(
            decl,
            "kit.addPlugin",
            "kit.addPlugin() takes a PluginDeclaration { src, export?, options? }.",
          ),
        );
        if (stored.name !== undefined && BOOTSTRAP_PLUGIN_NAMES.has(stored.name)) {
          const same = app._bootstrapDeclarations.findIndex((entry) => entry.name === stored.name);
          if (same >= 0) app._bootstrapDeclarations[same] = stored;
          else app._bootstrapDeclarations.push(stored);
          return;
        }
        app._pluginDeclarations.push(stored);
        app._pluginDeclarationOwners.push(moduleName);
      },

      /** Registers composables/utilities for auto-import. */
      addAutoImports(imports: AutoImport[]): void {
        app._autoImports.push(...imports);
      },

      /** Adds one Vite plugin to the build pipeline, after checking that it has a name. */
      addVitePlugin(plugin: VitePlugin): void {
        checkVitePlugin(plugin);
        app._vitePlugins.push(plugin);
      },

      /** Registers a build transform after checking its name and `run`. */
      addSourceTransform(transform: GwenSourceTransform): void {
        const value: unknown = transform;
        if (!isRecord(value) || typeof value["run"] !== "function") {
          throw sourceTransformInvalid(quotedTransformName(value), REASON_RUN, HINT_RUN);
        }
        const name = quotedTransformName(value);
        if (!isTransformName(name)) throw sourceTransformInvalid(name, REASON_NAME, HINT_NAME);
        const colon = name.indexOf(":");
        const namespace = name.slice(0, colon);
        if (namespace === "gwen") throw sourceTransformInvalid(name, REASON_GWEN, HINT_GWEN);
        const owner = registeredOwner(app._sourceTransforms, app._sourceTransformOwners, name);
        if (owner !== undefined) throw sourceTransformDuplicate(name, owner);
        app._sourceTransforms.push(transform);
        app._sourceTransformOwners.push(moduleName);
      },

      /** Records the feature the module needs. The names are checked once every `setup` has run. */
      useFeature: (feature) => app.features.use(moduleName, feature),

      /** Queues a Vite config extender function. */
      extendViteConfig(extender: (c: ViteUserConfig) => Partial<ViteUserConfig>): void {
        app._viteConfigExtenders.push(extender);
      },

      /** Subscribes to a build-time hook. */
      hook<H extends string & keyof GwenBuildHooks>(event: H, fn: GwenBuildHooks[H]): void {
        // TypeScript cannot fully preserve Hookable's callback inference when
        // forwarding a generic event key through this wrapper method.
        // `as never` is a local escape hatch that keeps strict typing at the
        // call sites while avoiding a broad `any` cast in framework internals.
        app.buildHooks.hook(event, fn as never); // boundary: hookable cannot keep the callback type through a generic event key
      },

      /**
       * Declared as a shallow `Readonly`. The value is frozen in depth, except `plugins` elements, `vite`, and `hooks`.
       */
      get options(): Readonly<ResolvedGwenConfig> {
        return resolved;
      },
    };
  }

  private async runSetup(
    resolved: Readonly<ResolvedGwenConfig>,
    mod: AnyGwenModule,
    options: Record<string, unknown>,
    label: string,
  ) {
    const kit = this._createKit(resolved, mod.meta.name);
    await this.buildHooks.callHook("module:before", mod);
    try {
      await mod.setup(options, kit);
    } catch (cause) {
      throw new GwenError(
        AppErrorCodes.MODULE_SETUP_FAILED,
        `${label} setup() threw: ${causeText(cause)}`,
        { cause },
      );
    }
    await this.buildHooks.callHook("module:done", mod);
  }
}

const REASON_NAME = 'the name must be "<namespace>:<transform>" in lower case';
const REASON_GWEN = 'the "gwen:" namespace is reserved for built-in transforms';
const REASON_RUN = "run is not a function";
const HINT_NAME = 'Use a lower-case name "<namespace>:<transform>", for example "tint:inline".';
const HINT_GWEN =
  'Choose a namespace other than "gwen". That namespace is reserved for built-in transforms.';
const HINT_RUN = "Set run to a function. It receives the program and the transform context.";
