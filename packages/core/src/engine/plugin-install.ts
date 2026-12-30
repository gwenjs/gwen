import type { Hookable } from "hookable";
import {
  GWEN_PLUGIN_KEYS,
  GWEN_PLUGIN_LIFECYCLE_HOOKS,
  type ForbiddenPluginKey,
  type GwenExtensionApi,
  type GwenPluginRequirement,
  type GwenServiceKey,
  type IGwenLogger,
} from "@gwenjs/schema";
import { withCleanup } from "../cleanup-context.js";
import type { GwenScope } from "../context/scope.js";
import { CoreErrorCodes } from "../errors.generated.js";
import {
  GwenPluginDependencyError,
  GwenPluginExtensionApiError,
  GwenPluginOptionsError,
  GwenPluginProvideError,
  GwenPluginShapeError,
  type GwenExtensionApiMismatch,
} from "../core/error-classes/plugin.js";
import { bindBuild, inBuild } from "./builds.js";
import { engineDev, type NameClaim } from "./dev-seam.js";
import { popEngine, pushEngine } from "./engine-local.js";
import type { GwenPlugin } from "./engine-types.js";
import { beginPluginSetup, endPluginSetup } from "../context/error-isolation.js";
import type { ScopedHooksTracker } from "./hook-tracker.js";
import { isExtensionApi, requiredPlugins, requirementName } from "./plugin-requirements.js";
import type { GwenRuntimeHooks } from "./runtime-hooks.js";

/** An actor plugin, as `defineActor` marks it. */
export interface ActorNamed extends GwenPlugin {
  /** Throws when `other` is an actor plugin too: two definitions under one name. */
  _twin?: (other: ActorNamed) => void;
  /** Dev only: the file of the definition, when the build tells it. */
  _file?: () => string | undefined;
}

/** The engine a plugin installs on. Read from the engine-context setter, so no engine type is named here. */
type InstallReceiver = Parameters<typeof pushEngine>[0];

/** What `openSetup` hands the installer: the object `setup` sees, then the scope it runs in. */
export type PluginSetupSession = readonly [Parameters<GwenPlugin["setup"]>[0], GwenScope];

/**
 * What the installer needs from the registry state, as callbacks. The state maps stay in the registry.
 * Failure order, relied on by the installer: `rollbackState` runs first, then the installer
 * runs the disposers (and `teardown` when a declared key was never provided), then removes hooks
 * and drops isolation.
 */
export interface PluginInstallHost {
  /** The plugin `commit` stored under `name`, or undefined. */
  pluginNamed(name: string): GwenPlugin | undefined;
  /** Name of the plugin that reserved `key`, or undefined. */
  reservedBy(key: string): string | undefined;
  /** Who stored `key` before `name` did; `name` wins when it already did. */
  ownerOf(name: string, key: string): string | undefined;
  /** Reserve every key for `name` until its install fails or it is removed. */
  reserve(name: string, keys: readonly string[]): void;
  /** Build the plugin scope and the setup object. The plugin scope is stored by the host before this returns. */
  openSetup(plugin: GwenPlugin, receiver: InstallReceiver): PluginSetupSession;
  /** Undo owned services, queued provides, reservations and the stored scope of a plugin that did not finish. */
  rollbackState(plugin: GwenPlugin): void;
  /** Store the plugin: install list, names, and the queued provides announced. */
  commit(plugin: GwenPlugin): void;
}

/** The collaborators the installer shares with the registry. */
export interface PluginInstallDeps {
  hooks: Hookable<GwenRuntimeHooks>;
  tracker: ScopedHooksTracker;
  assertState: (method: "use" | "unuse") => void;
  logger: IGwenLogger;
  debug: boolean;
  reportSetup: (plugin: GwenPlugin, error: unknown) => void;
  reportTeardown: (plugin: GwenPlugin, error: unknown) => void;
  dropIsolation: (name: string) => void;
  /** True when the service map already holds `key`. Engine-owned keys count. */
  hasService: (key: GwenServiceKey) => boolean;
}

export interface PluginInstaller {
  /** Not `async`: callers receive the install promise unchanged. */
  use(plugin: GwenPlugin, receiver: InstallReceiver): Promise<void>;
  /** The `onCleanup` disposer of the plugin's setup. Handed out once. */
  takeCleanup(name: string): (() => void) | undefined;
}

/** One installer per registry: its in-flight map and its disposers are per call, not module state. */
export function createPluginInstaller(
  host: PluginInstallHost,
  deps: PluginInstallDeps,
): PluginInstaller {
  /** In-flight installs. A name here is not installed yet. */
  const pending = new Map<string, Promise<void>>();
  /** Dispose functions collected by withCleanup() during plugin setup, keyed by plugin name. */
  const cleanups = new Map<string, () => void>();

  /** Lifecycle keys throw. Other own keys warn in dev when debug is on. */
  function assertShape(plugin: GwenPlugin): void {
    const found = Object.keys(plugin).filter((key): key is ForbiddenPluginKey =>
      Object.prototype.hasOwnProperty.call(GWEN_PLUGIN_LIFECYCLE_HOOKS, key),
    );
    if (found.length > 0) throw new GwenPluginShapeError(plugin.name, found);
    if (
      Object.prototype.hasOwnProperty.call(plugin, "extensionApi") &&
      !isExtensionApi(plugin.extensionApi)
    ) {
      throw new GwenPluginShapeError(plugin.name, ["extensionApi"]);
    }
    const required = plugin.requires?.plugins;
    if (required !== undefined) {
      if (!Array.isArray(required)) throw new GwenPluginShapeError(plugin.name, ["requires"]);
      const seen = new Set<string>();
      for (const entry of required) {
        const name = requirementName(entry);
        if (name === undefined || seen.has(name)) {
          throw new GwenPluginShapeError(plugin.name, ["requires"]);
        }
        seen.add(name);
      }
    }
    if (__GWEN_DEV__ && deps.debug) {
      const allowed: ReadonlySet<string> = new Set(GWEN_PLUGIN_KEYS);
      for (const key of Object.keys(plugin)) {
        if (allowed.has(key) || key.startsWith("_")) continue;
        deps.logger.warn(`[GWEN] plugin "${plugin.name}": unknown key "${key}" is ignored.`);
      }
    }
  }

  function missingRequirements(plugin: GwenPlugin): GwenPluginRequirement[] {
    const missing: GwenPluginRequirement[] = [];
    for (const entry of requiredPlugins(plugin)) {
      const pluginName = typeof entry === "string" ? entry : entry.name;
      if (host.pluginNamed(pluginName) === undefined)
        missing.push({ kind: "plugin", name: pluginName });
    }
    for (const name of plugin.requires?.services ?? []) {
      if (!deps.hasService(name)) missing.push({ kind: "service", name });
    }
    return missing;
  }

  function extensionApiMismatches(plugin: GwenPlugin): GwenExtensionApiMismatch[] {
    const mismatches: GwenExtensionApiMismatch[] = [];
    for (const entry of requiredPlugins(plugin)) {
      if (typeof entry === "string") continue;
      const required = entry.extensionApi;
      const actual: GwenExtensionApi | undefined = host.pluginNamed(entry.name)?.extensionApi;
      const compatible =
        actual !== undefined && actual.major === required.major && actual.minor >= required.minor;
      if (compatible) continue;
      mismatches.push({
        base: entry.name,
        required: { major: required.major, minor: required.minor },
        actual: actual === undefined ? null : { major: actual.major, minor: actual.minor },
      });
    }
    return mismatches;
  }

  function use(plugin: GwenPlugin, receiver: InstallReceiver): Promise<void> {
    try {
      deps.assertState("use");
      // An actor commits within its first `use()`: a name whose install still runs is held too.
      const held: ActorNamed | undefined = host.pluginNamed(plugin.name);
      // Dev: an actor the engine holds, or its saved code, says nothing, not even of its own keys.
      let claim: NameClaim = "other";
      if (__GWEN_DEV__) {
        claim = engineDev().claimName(receiver, held, plugin);
        if (claim === "same") return Promise.resolve();
        if (typeof claim !== "string") return claim;
      }
      // A second definition of an actor name. Dev lets it be when a save may explain it.
      if (claim === "other" && held !== plugin) held?._twin?.(plugin);
      assertShape(plugin);
      if (held !== undefined) {
        if (__GWEN_DEV__ && deps.debug) {
          deps.logger.warn(
            `[GWEN] plugin "${plugin.name}" is already installed; duplicate use() ignored.`,
          );
        }
        return Promise.resolve();
      }
      const inFlight = pending.get(plugin.name);
      if (inFlight !== undefined) {
        if (__GWEN_DEV__ && deps.debug) {
          deps.logger.warn(
            `[GWEN] plugin "${plugin.name}" is already installed; duplicate use() ignored.`,
          );
        }
        return inFlight;
      }

      const missing = missingRequirements(plugin);
      if (missing.length > 0) {
        return Promise.reject(
          new GwenPluginDependencyError({
            code: CoreErrorCodes.PLUGIN_DEPENDENCY_MISSING,
            plugin: plugin.name,
            missing,
          }),
        );
      }

      const mismatches = extensionApiMismatches(plugin);
      if (mismatches.length > 0) {
        return Promise.reject(new GwenPluginExtensionApiError({ plugin: plugin.name, mismatches }));
      }

      const issues = plugin.validateOptions?.() ?? [];
      if (issues.length > 0) {
        return Promise.reject(new GwenPluginOptionsError(plugin.name, issues));
      }

      const provides = plugin.provides;
      if (provides !== undefined && provides.length > 0) {
        const taken = [...new Set(provides)].filter(
          (key) => deps.hasService(key) || host.reservedBy(key) !== undefined,
        );
        const first = taken[0];
        if (first !== undefined) {
          return Promise.reject(
            new GwenPluginProvideError({
              code: CoreErrorCodes.PLUGIN_PROVIDE_DUPLICATE,
              plugin: plugin.name,
              keys: taken,
              owner: host.ownerOf(plugin.name, first) ?? host.reservedBy(first) ?? "<engine>",
            }),
          );
        }
        host.reserve(plugin.name, provides);
      }

      const run = runInstall(plugin, receiver);
      pending.set(plugin.name, run);
      const drop = (): void => {
        pending.delete(plugin.name);
      };
      // A use() queued earlier in this tick still sees the settled run for one microtask.
      // Side reaction only. Wrapping `run` would settle one microtask later.
      void run.then(drop, drop);
      return run;
    } catch (error) {
      return Promise.reject(error);
    }
  }

  async function runInstall(plugin: GwenPlugin, receiver: InstallReceiver): Promise<void> {
    const [engine, scope] = host.openSetup(plugin, receiver);

    try {
      // Engine context outermost, then the plugin scope, then cleanup capture.
      // Nesting another engine is allowed (no "Context conflict").
      // Attribution and the scope cover only the synchronous part of setup.
      let setupResult: void | Promise<void> | undefined;
      const previousSetup = beginPluginSetup(plugin);
      const previousEngine = pushEngine(receiver);
      try {
        try {
          const setup = () => {
            // Dev: a `use()` this setup makes after an `await` keeps the files it runs under.
            if (__GWEN_DEV__) bindBuild(engine);
            return scope.run(() =>
              withCleanup(() => {
                setupResult = plugin.setup(engine);
              }),
            );
          };
          const [, dispose] = __GWEN_DEV__ ? inBuild([`plugin:${plugin.name}`], setup) : setup();
          cleanups.set(plugin.name, dispose);
        } finally {
          popEngine(receiver, previousEngine);
        }
      } finally {
        endPluginSetup(previousSetup);
      }
      if (setupResult instanceof Promise) await setupResult;
    } catch (err) {
      host.rollbackState(plugin);
      // A throwing onCleanup is reported. It must not replace the setup error
      // or skip the rest of this rollback. The report isolates the plugin: clear it
      // so a fixed plugin under the same name keeps its hooks. Same engine context
      // as removal: the disposers may read it.
      const previousEngine = pushEngine(receiver);
      try {
        disposeSetup(plugin, scope);
      } finally {
        popEngine(receiver, previousEngine);
        deps.tracker.removeAll(plugin.name, receiver.hooks);
        deps.dropIsolation(plugin.name);
      }
      deps.reportSetup(plugin, err);
      throw err;
    }

    // Every declared key must be in the map before anything is announced.
    // A plugin that fails here is rolled back and torn down. It is not a setup error.
    const declared = [...new Set(plugin.provides)];
    const absent = declared.filter((key) => !deps.hasService(key));
    if (absent.length > 0) {
      host.rollbackState(plugin);
      // The disposers and `teardown` may read the engine context, as on removal.
      const previousEngine = pushEngine(receiver);
      try {
        disposeSetup(plugin, scope);
        await plugin.teardown?.();
      } catch (teardownError: unknown) {
        deps.reportTeardown(plugin, teardownError);
      } finally {
        popEngine(receiver, previousEngine);
        deps.tracker.removeAll(plugin.name, receiver.hooks);
        deps.dropIsolation(plugin.name);
      }
      throw new GwenPluginProvideError({
        code: CoreErrorCodes.PLUGIN_PROVIDE_MISSING,
        plugin: plugin.name,
        keys: absent,
        declared,
      });
    }

    host.commit(plugin);
    // The receiver may be a setup proxy. Its hooks reject this reserved name.
    await deps.hooks.callHook("plugin:registered", plugin.name);
    if (deps.debug) {
      deps.logger.debug(`plugin registered: ${plugin.name}`);
    }
  }

  /** Run the plugin scope and the `onCleanup` disposer. A throw is reported, not rethrown. */
  function disposeSetup(plugin: GwenPlugin, scope: GwenScope): void {
    const dispose = takeCleanup(plugin.name);
    try {
      scope.dispose();
    } catch (cleanupError: unknown) {
      deps.reportTeardown(plugin, cleanupError);
    }
    try {
      dispose?.();
    } catch (cleanupError: unknown) {
      deps.reportTeardown(plugin, cleanupError);
    }
  }

  function takeCleanup(name: string): (() => void) | undefined {
    const dispose = cleanups.get(name);
    cleanups.delete(name);
    return dispose;
  }

  return { use, takeCleanup };
}
