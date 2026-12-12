import type { Hookable } from "hookable";
import type { GwenServiceKey, IGwenLogger } from "@gwenjs/schema";
import { GwenScope, isUpdatePhaseHook, withSystemDepth } from "../context/scope.js";
import {
  CoreErrorCodes,
  GwenPluginDependencyError,
  GwenPluginProvideError,
} from "./engine-errors.js";
import { popEngine, pushEngine, unwrapEngine } from "./engine-local.js";
import type { ServiceChangeNotice } from "./service-change.js";
import type { ServiceWriteResult } from "./service-container.js";
import type { EngineErrorBus, GwenEngine, GwenPlugin } from "./engine-types.js";
import { currentPluginSetupTarget, guardHandler } from "./error-isolation.js";
import { ScopedHooksTracker } from "./hook-tracker.js";
import {
  createPluginInstaller,
  type PluginInstaller,
  type PluginSetupSession,
} from "./plugin-install.js";
import { requiredPlugins } from "./plugin-requirements.js";
import type { GwenRuntimeHooks } from "./runtime-hooks.js";
import { assertHookName } from "../hooks/hook-name.js";

/**
 * Collaborators `use` / `unuse` need from the facade.
 * `debug` is readonly on the engine, so the boolean is read once here.
 * `hooks`, `logger`, and `errors` are the live objects, not copies.
 */
export interface PluginRegistryDeps {
  hooks: Hookable<GwenRuntimeHooks>;
  tracker: ScopedHooksTracker;
  errors: EngineErrorBus;
  assertState: (method: "use" | "unuse") => void;
  logger: IGwenLogger;
  debug: boolean;
  remember: (proxy: GwenEngine) => void;
  frame: () => number;
  reportSetup: (plugin: GwenPlugin, error: unknown) => void;
  reportTeardown: (plugin: GwenPlugin, error: unknown) => void;
  dropIsolation: (name: string) => void;
  /** True when the service map already holds `key`. Engine-owned keys count. */
  hasService: (key: GwenServiceKey) => boolean;
  /**
   * Remove `key` only while the map still holds `expected`.
   * Engine-owned keys stay. This must not check engine state.
   */
  deleteService: (key: string, expected: unknown) => boolean;
  /** Classify and store. Does not announce. Same state gate as `ServiceContainer.provide`. */
  writeService: (key: string, value: unknown) => ServiceWriteResult;
  /** Isolated `service:provided` / `service:removed`. */
  emitServiceChange: (notice: ServiceChangeNotice) => void;
  /** Release the component types first registered by `plugin`; called on `unuse` only. */
  releaseComponents: (plugin: string) => void;
}

interface QueuedProvide {
  readonly key: string;
  readonly value: unknown;
  readonly previous: unknown;
  readonly previousOwner: string | undefined;
  readonly overwrite: boolean;
}

/**
 * Plugin list, scoped hook capture, and use/unuse.
 * @internal
 */
export class PluginRegistry {
  private readonly _plugins: GwenPlugin[] = [];
  private readonly _pluginNames = new Set<string>();
  /** In-flight removals. A second `_remove` for that name awaits this promise. */
  private readonly _removing = new Map<string, Promise<void>>();
  /** Plugin name → scope for that plugin's setup and lifetime. */
  private readonly _scopes = new Map<string, GwenScope>();
  /** Plugin name → service key → value that plugin's setup proxy provided. */
  private readonly _owned = new Map<string, Map<string, unknown>>();
  /** Provides made during `setup`, flushed after the name is stored. */
  private readonly _queued = new Map<string, QueuedProvide[]>();
  /** Declared key → name of the plugin that holds it from `use()` until its install fails or it is removed. */
  private readonly _reserved = new Map<string, string>();
  /** First value a not-yet-installed plugin replaced. Restored if `setup` throws. */
  private readonly _rollback = new Map<string, Map<string, { readonly previous: unknown }>>();

  private readonly _installer: PluginInstaller;

  constructor(private readonly deps: PluginRegistryDeps) {
    this._installer = createPluginInstaller(
      {
        installed: (name) => this._pluginNames.has(name),
        pluginNamed: (name) => this.pluginNamed(name),
        hasService: (key) => deps.hasService(key),
        reservedBy: (key) => this._reserved.get(key),
        ownerOf: (name, key) => this._ownerOf(name, key),
        reserve: (name, keys) => {
          for (const key of keys) this._reserved.set(key, name);
        },
        openSetup: (plugin, receiver) => this._openSetup(plugin, receiver),
        rollbackState: (plugin) => this._rollbackState(plugin),
        commit: (plugin) => this._commit(plugin),
      },
      deps,
    );
  }

  pluginNamed(name: string): GwenPlugin | undefined {
    return this._plugins.find((plugin) => plugin.name === name);
  }

  /** Installed plugin names in install order. A fresh array on each call. */
  pluginNames(): string[] {
    return this._plugins.map((plugin) => plugin.name);
  }

  clearHooks(): void {
    this.deps.tracker.clearAll(this.deps.hooks);
  }

  // Not `async`: callers must receive the installer's promise unchanged.
  use(plugin: GwenPlugin, receiver: GwenEngine): Promise<void> {
    return this._installer.use(plugin, receiver);
  }

  /** Build the plugin scope and the setup proxy. The scope is stored before `setup` runs. */
  private _openSetup(plugin: GwenPlugin, receiver: GwenEngine): PluginSetupSession {
    const scopedHooks = this._createScopedHooks(plugin.name, receiver);
    // Real receiver: the object useEngine() returns during setup, and the one
    // bindFailureReporter is bound to. useHook() guards against that object.
    // id is the plugin name because GwenScope.hook builds the isolation target
    // from meta, and a plugin target is looked up by target.id.
    // scope.engine.provide(...) is not attributed to the plugin the way
    // engine.provide on the setup parameter is. Nothing here relies on that.
    const scope = new GwenScope(receiver, {
      type: "plugin",
      id: plugin.name,
      name: plugin.name,
    });
    this._scopes.set(plugin.name, scope);
    return { engine: this._withScopedHooks(plugin.name, scopedHooks, receiver, scope), scope };
  }

  /** Store a plugin whose setup finished and whose declared keys are all present. */
  private _commit(plugin: GwenPlugin): void {
    this._plugins.push(plugin);
    this._pluginNames.add(plugin.name);
    this._rollback.delete(plugin.name);
    this._flushProvides(plugin.name);
  }

  /** Services, queue, reservations and scope entry of a plugin that did not finish installing. */
  private _rollbackState(plugin: GwenPlugin): void {
    const name = plugin.name;
    this._queued.delete(name);
    this._dropOwned(name);
    this._releaseReserved(plugin);
    this._scopes.delete(name);
  }

  private _releaseReserved(plugin: GwenPlugin): void {
    for (const key of plugin.provides ?? []) {
      if (this._reserved.get(key) === plugin.name) this._reserved.delete(key);
    }
  }

  async unuse(name: string, receiver: GwenEngine): Promise<void> {
    this.deps.assertState("unuse");
    const plugin = this._plugins.find((item) => item.name === name);
    if (plugin === undefined) return;
    const dependents = this._dependentsOf(name);
    if (dependents.length > 0) {
      throw new GwenPluginDependencyError({
        code: CoreErrorCodes.PLUGIN_IN_USE,
        plugin: name,
        dependents,
      });
    }
    await this._remove(plugin, receiver, "unuse");
  }

  /** Last installed first. No state check and no dependency check: `stop()` calls this. */
  async teardownAll(receiver: GwenEngine): Promise<void> {
    for (const plugin of [...this._plugins].reverse()) {
      await this._remove(plugin, receiver, "stop");
    }
  }

  /**
   * Installed plugins, in install order, that still require `name` or one of its services.
   * @internal Read by the dev-only plugin host of `hmr/plugin-host.ts`.
   */
  _dependentsOf(name: string): string[] {
    const owned = this._owned.get(name);
    const dependents: string[] = [];
    for (const plugin of this._plugins) {
      const requires = plugin.requires;
      const needsPlugin = requiredPlugins(plugin).some((entry) => {
        const requiredName = typeof entry === "string" ? entry : entry.name;
        return requiredName === name;
      });
      const needsService =
        owned !== undefined && (requires?.services ?? []).some((key) => owned.has(key));
      if (needsPlugin || needsService) dependents.push(plugin.name);
    }
    return dependents;
  }

  /**
   * One removal path for `unuse` and `stop`.
   * A second call for the same name awaits the in-flight promise.
   * The promise is stored before the body runs, so `stop()` waits for an in-flight `unuse`.
   * A `teardown` that awaits `unuse` of its own name waits on this same promise.
   */
  private _remove(
    plugin: GwenPlugin,
    receiver: GwenEngine,
    reason: "unuse" | "stop",
  ): Promise<void> {
    const name = plugin.name;
    const inFlight = this._removing.get(name);
    if (inFlight !== undefined) return inFlight;

    let resolveRun: () => void = () => {};
    let rejectRun: (error: unknown) => void = () => {};
    const run = new Promise<void>((resolve, reject) => {
      resolveRun = resolve;
      rejectRun = reject;
    });
    this._removing.set(name, run);
    void this._finishRemove(plugin, receiver, reason).then(
      () => {
        this._removing.delete(name);
        resolveRun();
      },
      (error: unknown) => {
        this._removing.delete(name);
        rejectRun(error);
      },
    );
    return run;
  }

  /**
   * Services go first, then the setup disposer, then `teardown`, then the
   * component release. The release is the last `finally` step, and only for
   * `unuse`: the plugin's queries and entities are gone by then.
   * The disposer is inside the `try`: a throwing `onCleanup` is reported and
   * `teardown` still runs. Hook removal stays in `finally`. A throwing release
   * is reported and does not skip hooks, isolation, or the plugins list.
   */
  private async _finishRemove(
    plugin: GwenPlugin,
    receiver: GwenEngine,
    reason: "unuse" | "stop",
  ): Promise<void> {
    const name = plugin.name;
    this._dropOwned(name, reason);
    this._releaseReserved(plugin);
    const dispose = this._installer.takeCleanup(name);
    const scope = this._scopes.get(name);
    this._scopes.delete(name);
    const previousEngine = pushEngine(receiver);
    try {
      try {
        scope?.dispose();
        dispose?.();
      } catch (cleanupError: unknown) {
        this.deps.reportTeardown(plugin, cleanupError);
      }
      await plugin.teardown?.();
    } catch (err) {
      this.deps.reportTeardown(plugin, err);
    } finally {
      popEngine(receiver, previousEngine);
      this.deps.tracker.removeAll(name, receiver.hooks);
      this.deps.dropIsolation(name);
      const idx = this._plugins.indexOf(plugin);
      if (idx !== -1) this._plugins.splice(idx, 1);
      this._pluginNames.delete(name);
      if (reason === "unuse") {
        try {
          this.deps.releaseComponents(name);
        } catch (releaseError: unknown) {
          this.deps.reportTeardown(plugin, releaseError);
        }
      }
    }
  }

  /**
   * Reverse provide order. Shared by a failed `setup` and removal step (0).
   * Emits `service:removed` only when `delete` returns true and a reason is set.
   * The key is already gone. `value` is the value that was removed.
   */
  private _dropOwned(name: string, reason?: "unuse" | "stop"): void {
    const owned = this._owned.get(name);
    const rollback = this._rollback.get(name);
    if (owned !== undefined) {
      for (const key of [...owned.keys()].reverse()) {
        const value = owned.get(key);
        const undo = rollback?.get(key);
        if (reason === undefined && undo !== undefined) {
          this.deps.writeService(key, undo.previous);
          continue;
        }
        const removed = this.deps.deleteService(key, value);
        if (removed && reason !== undefined) {
          this.deps.emitServiceChange({
            hook: "service:removed",
            key,
            value,
            owner: name,
            reason,
          });
        }
      }
    }
    this._owned.delete(name);
    this._rollback.delete(name);
    this._queued.delete(name);
  }

  private _flushProvides(name: string): void {
    const queued = this._queued.get(name);
    this._queued.delete(name);
    if (queued === undefined) return;
    for (const item of queued) this._emitProvide(name, item);
  }

  /** `service:removed` names the owner of the value that was replaced. */
  private _emitProvide(name: string, item: QueuedProvide): void {
    if (item.overwrite && item.previousOwner !== undefined && item.previousOwner !== name) {
      this._owned.get(item.previousOwner)?.delete(item.key);
    }
    if (item.overwrite) {
      this.deps.emitServiceChange({
        hook: "service:removed",
        key: item.key,
        value: item.previous,
        owner: item.previousOwner,
        reason: "overwrite",
      });
    }
    this.deps.emitServiceChange({
      hook: "service:provided",
      key: item.key,
      value: item.value,
      owner: name,
      reason: item.overwrite ? "overwrite" : "install",
    });
  }

  /** Who held `key` before this plugin's write. Self wins when it already did. */
  private _ownerOf(self: string, key: string): string | undefined {
    if (this._owned.get(self)?.has(key)) return self;
    for (const [owner, keys] of this._owned) {
      if (owner !== self && keys.has(key)) return owner;
    }
    return undefined;
  }

  /** `same` does not take ownership. Engine-owned keys are stored and not announced. */
  private _recordProvide(name: string, key: string, value: unknown): void {
    const write = this.deps.writeService(key, value);
    if (write.kind === "same") return;
    const previousOwner = this._ownerOf(name, key);
    const installed = this._pluginNames.has(name);
    if (!installed && write.kind === "overwrite" && !this._owned.get(name)?.has(key)) {
      let roll = this._rollback.get(name);
      if (roll === undefined) {
        roll = new Map<string, { readonly previous: unknown }>();
        this._rollback.set(name, roll);
      }
      roll.set(key, { previous: write.previous });
    }
    this._ownedFor(name).set(key, value);
    if (write.kind !== "created" && write.kind !== "overwrite") return;
    const item: QueuedProvide = {
      key,
      value,
      previous: write.kind === "overwrite" ? write.previous : undefined,
      previousOwner: write.kind === "overwrite" ? previousOwner : undefined,
      overwrite: write.kind === "overwrite",
    };
    if (this._pluginNames.has(name)) {
      this._emitProvide(name, item);
      return;
    }
    let queued = this._queued.get(name);
    if (queued === undefined) {
      queued = [];
      this._queued.set(name, queued);
    }
    queued.push(item);
  }

  //
  // RFC-001 (Plugin Lifecycle):
  // `engineWithScopedHooks` (a Proxy of the receiver) is what `plugin.setup()` sees.
  // This proxy captures the plugin's name. Any hook registered via `engine.hooks.hook()`
  // by this plugin is trapped and tracked by `ScopedHooksTracker` using this captured name.
  //
  // CRITICAL async factory lifetime warning:
  // If `plugin.setup()` is async, or returning an async factory, the Proxy
  // instance (`engineWithScopedHooks`) is bound to the closure at invocation time.
  // Avoid leaking this proxy outside setup; subsequent system/feature
  // declarations should ideally use the actual resolved engine from context.
  //

  private _createScopedHooks(pluginName: string, receiver: GwenEngine): Hookable<GwenRuntimeHooks> {
    const tracker = this.deps.tracker;
    const realHooks = receiver.hooks;
    const errors = this.deps.errors;
    const frame = this.deps.frame;
    // A memory-grow failure keeps the plugin name and does not isolate it.
    // Later hooks in the same frame, including this plugin, still run.
    const emitGrowError = (error: unknown): void => {
      const message = error instanceof Error ? error.message : String(error);
      errors.emit({
        level: "error",
        code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
        message: `[${pluginName}] engine:memory-grow threw: ${message}`,
        source: pluginName,
        error,
        context: { frame: frame() },
      });
    };
    const callHook = guardReservedCall(realHooks, "callHook", 0);
    const callHookParallel = guardReservedCall(realHooks, "callHookParallel", 0);
    const callHookWith = guardReservedCall(realHooks, "callHookWith", 1);
    const scoped = new Proxy(realHooks, {
      get(target, prop) {
        if (prop === "hook") {
          // removeHook with a bad name is harmless, unchecked on purpose.
          return (event: string, fn: (...args: unknown[]) => unknown) => {
            assertHookName(String(event), "engine.hooks.hook", false);
            const setup = currentPluginSetupTarget();
            let registered =
              event === "engine:memory-grow"
                ? async (info: unknown) => {
                    try {
                      await fn(info);
                    } catch (error: unknown) {
                      emitGrowError(error);
                    }
                  }
                : setup && setup.id === pluginName
                  ? guardHandler(fn, setup, event, receiver)
                  : fn;
            if (__GWEN_DEV__) {
              // Dev only: the handler gets four arguments. Wrap before track(), so removal matches.
              if (isUpdatePhaseHook(event)) {
                registered = withSystemDepth(unwrapEngine(receiver), registered);
              }
            }
            tracker.track(pluginName, event, registered);
            const register = Reflect.get(target, "hook");
            if (typeof register !== "function") return undefined;
            return Reflect.apply(register, target, [event, registered]);
          };
        }
        if (prop === "callHook") return callHook;
        if (prop === "callHookParallel") return callHookParallel;
        if (prop === "callHookWith") return callHookWith;
        return Reflect.get(target, prop);
      },
    });
    return scoped;
  }

  private _ownedFor(name: string): Map<string, unknown> {
    const existing = this._owned.get(name);
    if (existing !== undefined) return existing;
    const owned = new Map<string, unknown>();
    this._owned.set(name, owned);
    return owned;
  }

  private _withScopedHooks(
    pluginName: string,
    scopedHooks: Hookable<GwenRuntimeHooks>,
    receiver: GwenEngine,
    scope: GwenScope,
  ): GwenEngine {
    const proxy = new Proxy(receiver, {
      get: (target, prop) => {
        if (prop === "hooks") return scopedHooks;
        // A provide through this proxy is queued. A provide on the real engine is not.
        // Only this proxy checks the declaration: the real engine's provide stays a plain set.
        // The check reads the live install and reservation: a key is open to this plugin
        // from `use()` until its install fails or it is removed. A provide through a proxy
        // captured by a dead install cannot leak a key, even if the name is installed again.
        if (prop === "provide") {
          return (key: string, value: unknown): void => {
            if (this._scopes.get(pluginName) !== scope || this._reserved.get(key) !== pluginName) {
              throw new GwenPluginProvideError({
                code: CoreErrorCodes.PLUGIN_PROVIDE_UNDECLARED,
                plugin: pluginName,
                keys: [key],
              });
            }
            this._recordProvide(pluginName, key, value);
          };
        }
        return Reflect.get(target, prop);
      },
    });
    // setup() receives this proxy. Pool dormancy looks the proxy up, not the class.
    this.deps.remember(proxy);
    return proxy;
  }

  /**
   * Installed plugins in install order.
   * The array is a copy. The plugin objects are the live ones.
   * @internal
   */
  list(): readonly GwenPlugin[] {
    return this._plugins.slice();
  }

  /**
   * Name of the plugin whose setup stored `key`, or undefined when none did.
   * Engine-owned keys are not recorded here.
   * @internal
   */
  ownerOfService(key: string): string | undefined {
    for (const [name, keys] of this._owned) {
      if (keys.has(key)) return name;
    }
    return undefined;
  }
}

type LooseCall = (...args: readonly unknown[]) => unknown;

/** Read a hookable method and keep the live hookable as `this`. */
function readCall(target: object, prop: string): LooseCall {
  const value: unknown = Reflect.get(target, prop);
  if (typeof value !== "function") return () => undefined;
  return (...args) => Reflect.apply(value, target, args);
}

/**
 * One wrapper per method, created once per install.
 * `nameAt` is 0 for `callHook` / `callHookParallel`, 1 for `callHookWith`.
 */
function guardReservedCall(target: object, method: string, nameAt: number): LooseCall {
  const fn = readCall(target, method);
  return (...args) => {
    const raw = args[nameAt];
    assertHookName(typeof raw === "string" ? raw : String(raw), `engine.hooks.${method}`, true);
    return fn(...args);
  };
}
