/**
 * Collaborators built once, in dependency order, before the first frame.
 * @internal
 */

import { createHooks, type Hookable } from "hookable";
import {
  ENGINE_DEFAULTS,
  GWEN_INTROSPECTION_DEFAULT_MAX_PAGE,
  type GwenHoldReason,
  type GwenLogLevel,
  type IGwenLogger,
} from "@gwenjs/schema";
import type { GwenRuntimeHooks } from "./runtime-hooks";
import { CoreErrorCodes } from "../errors.generated.js";
import { featureOff } from "../context/scope-halt.js";
import { isolateListeners, type SimHoldHook } from "./sim-hold.js";
import { stringPoolFor } from "./string-pool-for.js";
import { consoleLogProvider } from "../logger/console-log-provider";
import { GwenLogger } from "../logger/gwen-logger";
import { WasmBridgeImpl } from "../bridge/wasm-bridge";
import { transformBridge } from "../bridge/transform-bridge.js";
import type { CoreVariant } from "../bridge/wasm-bridge-types.js";
import { EngineMemory } from "./engine-memory.js";
import type { EntityId } from "./engine-api";
import { createErrorBus } from "./error-bus.js";
import { bindFailureReporter, isIsolated } from "../context/error-isolation.js";
import { ScopedHooksTracker } from "./hook-tracker.js";
import { PluginRegistry } from "./plugin-registry.js";
import { componentListing, componentRegistryFor } from "./engine-component-registry.js";
import { ServiceContainer } from "./service-container.js";
import { announceDirectWrite, emitServiceChange } from "./service-change.js";
import { EngineEntities } from "./engine-entities.js";
import { EngineStatsRecorder } from "./engine-stats.js";
import { EngineStateMachine } from "./engine-state.js";
import { EngineErrorPolicy } from "./engine-error-policy.js";
import { EngineLoop } from "./engine-loop.js";
import { updateTransformsReported } from "./fixed-display.js";
import { TransformReader2DImpl } from "./transform-reader-2d.js";
import { TransformReader3DImpl } from "./transform-reader-3d.js";
import {
  bindEngineOnHooks,
  emitBulkSpawn,
  emitEntityDestroy,
  emitEntitySpawn,
  hookEngineListener,
  listHookCounts,
  trackCoreHookListeners,
} from "./hook-dispatch.js";
import { engineDev } from "./dev-seam.js";
import { rememberEngineInternals } from "./engine-internals.js";
import { WasmModuleRunner } from "./wasm-module-runner.js";
import type { GwenEngineOptions } from "./engine-types.js";
import type { ScopeEngine } from "../context/scope.js";
import { DisposableRegistry, createDisposable } from "../disposable.js";
import type { ComponentType } from "../types/entity";

declare const __GWEN_SIM_HOLD__: boolean | undefined;

const noHold = (): void => {};

export abstract class EngineCollaborators {
  readonly maxEntities: number;
  readonly targetFPS: number;
  readonly maxDeltaSeconds: number;
  private _timeScale = 1;
  /** A change emits `engine:timescale` with the new and the previous value. */
  get timeScale(): number {
    return this._timeScale;
  }
  set timeScale(value: number) {
    const previous = this._timeScale;
    if (value === previous) return;
    this._timeScale = value;
    this._emitSimHook("engine:timescale", [value, previous]);
  }
  /** `false` makes every hold a no-op (server, headless). */
  pausable = true;
  /** `false` keeps the simulation running while the tab is hidden. Read by the hidden-tab hold. */
  pauseWhenHidden = true;
  private readonly _holdReasons: GwenHoldReason[] = [];
  /** True while at least one hold is live. */
  get simulationPaused(): boolean {
    return this._holdReasons.length > 0;
  }
  /** Live holds. The loop reads it each frame. @internal */
  get simulationHolds(): number {
    return this._holdReasons.length;
  }
  /** The reason of each live hold, oldest first. */
  get simulationHoldReasons(): readonly GwenHoldReason[] {
    return this._holdReasons;
  }
  /**
   * Stop simulation time until the returned function is called. Holds add up.
   *
   * @throws {GwenError} `CORE:FEATURE_DISABLED` when the build has the feature `simulationHold` off.
   */
  holdSimulation(reason: GwenHoldReason = "game"): () => void {
    // Read in place, not through a constant: a build with the flag on folds the test and drops the throw.
    if (typeof __GWEN_SIM_HOLD__ !== "undefined" && !__GWEN_SIM_HOLD__)
      throw featureOff("simulationHold", "holdSimulation()", "holdSimulation");
    if (!this.pausable) return noHold;
    this._holdReasons.push(reason);
    if (this._holdReasons.length === 1)
      this._emitSimHook("engine:pause", [this._holdReasons.slice()]);
    let live = true;
    return () => {
      if (!live) return;
      live = false;
      const at = this._holdReasons.indexOf(reason);
      if (at !== -1) this._holdReasons.splice(at, 1);
      if (this._holdReasons.length === 0) this._emitSimHook("engine:resume", [[]]);
    };
  }
  private _emitSimHook<K extends SimHoldHook>(
    name: K,
    args: Parameters<GwenRuntimeHooks[K]>,
  ): void {
    const report = (error: unknown, hook: SimHoldHook): void => {
      this._policy.reportCaught(error, hook, {
        code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
        source: hook,
      });
    };
    this.hooks.callHookWith(isolateListeners(this.asEngine(), report, name), name, args);
  }
  readonly variant: CoreVariant;
  readonly debug: boolean;
  readonly logger: IGwenLogger;
  physicsHz: number;
  maxCatchupSteps: number;

  readonly disposables: DisposableRegistry;

  protected readonly _pluginRegistry: PluginRegistry;
  protected readonly _serviceContainer: ServiceContainer;
  protected readonly _stateMachine: EngineStateMachine;
  /** Error policy for this engine. @internal */
  protected readonly _policy: EngineErrorPolicy;
  protected readonly _memory: EngineMemory;
  protected readonly _wasmRunner: WasmModuleRunner;
  protected readonly _stats: EngineStatsRecorder;
  protected readonly _loop: EngineLoop;
  readonly hooks: Hookable<GwenRuntimeHooks> = createHooks<GwenRuntimeHooks>();
  /** @internal */ readonly _bridge: WasmBridgeImpl;
  /** @internal */ readonly _ownsBridge: boolean;
  protected readonly _entities: EngineEntities;

  /**
   * The facade returns this engine.
   * Called from this constructor, so it must not read subclass fields.
   */
  protected abstract asEngine(): ScopeEngine;

  abstract getOrRegisterComponent(type: ComponentType): number;

  constructor(opts: GwenEngineOptions) {
    const engine = this.asEngine();
    const hookCounts = trackCoreHookListeners(this.hooks);
    this._bridge = opts._bridge ?? new WasmBridgeImpl();
    this._ownsBridge = opts._bridge === undefined || opts._ownsBridge === true;
    this.maxEntities = opts.maxEntities ?? ENGINE_DEFAULTS.maxEntities;
    this.maxDeltaSeconds = opts.maxDeltaSeconds ?? ENGINE_DEFAULTS.maxDeltaSeconds;
    this.variant = opts.variant ?? "light";
    this.debug = opts.debug ?? ENGINE_DEFAULTS.debug;
    this.physicsHz = opts.physicsHz ?? ENGINE_DEFAULTS.physicsHz;
    // A fixed-step engine has no picture limit unless one is written.
    this.targetFPS = opts.targetFPS ?? (this.physicsHz > 0 ? 0 : ENGINE_DEFAULTS.targetFPS);
    this.maxCatchupSteps = opts.maxCatchupSteps ?? ENGINE_DEFAULTS.maxCatchupSteps;
    this._stats = new EngineStatsRecorder({
      targetFPS: this.targetFPS,
      debug: this.debug,
      entityCount: () => this._entities.count(),
      linearMemory: () => {
        const readMemory = this._bridge.getLinearMemory;
        if (typeof readMemory !== "function") return null;
        return readMemory.call(this._bridge);
      },
      phaseMs: () => this._loop.lastPhaseMs,
    });
    const configured = opts.logger;
    const providers = configured?.providers ?? [consoleLogProvider()];
    const level: GwenLogLevel = configured?.minLevel ?? (this.debug ? "debug" : "warn");
    this.logger = new GwenLogger(
      providers,
      level,
      "gwen:core",
      undefined,
      () => this._stats.frameCount,
    );
    this.disposables = new DisposableRegistry(this.logger);
    // `provide` calls `assert` immediately. The machine exists before the first one.
    this._stateMachine = new EngineStateMachine({
      hooks: this.hooks,
      logger: this.logger,
      cancelFrame: () => this._loop.cancel(),
    });
    this._serviceContainer = new ServiceContainer({
      assertState: (method) => this._stateMachine.assert(method),
      onDirectWrite: (key, value, write) => {
        announceDirectWrite(engine, String(key), value, write);
      },
    });
    this._serviceContainer.provide("wasm:bridge", this._bridge);
    this._serviceContainer.provide("logger", this.logger);
    const reportDestroyFailure = (id: EntityId, error: unknown): void => {
      this._policy.reportEntityDestroyFailure(id, error);
    };
    this._entities = new EngineEntities({
      maxEntities: this.maxEntities,
      assertState: (method) => this._stateMachine.assert(method),
      emitDestroy: (id) => emitEntityDestroy(engine, this.hooks, reportDestroyFailure, id),
      emitSpawn: (id) => emitEntitySpawn(engine, id),
      emitBulkSpawn: (spawned, generations) => emitBulkSpawn(engine, spawned, generations),
      hookCounts,
      reportInconsistent: (error) => {
        this._policy.reportCaught(error, "defer-create");
      },
      engine,
      bridge: this._bridge,
    });
    this.hooks.hook("engine:stop", () => {
      this._entities.releaseQueries();
    });

    const errorBus = opts.errorBus ?? createErrorBus({ logger: this.logger });
    this._policy = new EngineErrorPolicy({
      bus: errorBus,
      hooks: this.hooks,
      logger: this.logger,
      state: this._stateMachine,
      frame: () => this._stats.frameCount,
      debug: this.debug,
      owner: this,
      disposables: this.disposables,
      pluginNamed: (name) => this._pluginRegistry.pluginNamed(name),
      bridge: this._bridge,
    });
    this._serviceContainer.provide("errors", errorBus);
    this._pluginRegistry = new PluginRegistry({
      hooks: this.hooks,
      tracker: new ScopedHooksTracker(),
      errors: errorBus,
      assertState: (method) => this._stateMachine.assertPlugin(method),
      logger: this.logger,
      debug: this.debug,
      remember: (proxy) => this._rememberInternals(proxy),
      frame: () => this._stats.frameCount,
      reportSetup: (plugin, error) => this._policy.reportSetupError(plugin, error),
      reportTeardown: (plugin, error) => this._policy.reportTeardown(plugin, error),
      dropIsolation: (name) => this._policy.dropIsolation(name),
      hasService: (key) => this._serviceContainer.has(key),
      deleteService: (key, expected) => this._serviceContainer.delete(key, expected),
      writeService: (key, value) => this._serviceContainer.write(key, value),
      emitServiceChange: (notice) => {
        emitServiceChange(engine, notice);
      },
      releaseComponents: (plugin) => {
        componentRegistryFor(engine).releaseOwnedBy(plugin);
      },
    });
    bindFailureReporter(this, (error, target, hook) => {
      this._policy.reportCaught(error, hook, { target });
    });
    this._memory = new EngineMemory(this._bridge, errorBus);
    this._serviceContainer.provide("memory", this._memory);
    this._wasmRunner = new WasmModuleRunner({
      bridge: this._bridge,
      maxEntities: this.maxEntities,
      disposables: this.disposables,
      memory: this._memory,
      assertState: (method) => this._stateMachine.assert(method),
      isFaulted: () => this._stateMachine.isFaulted(),
      isIsolated: (id) => isIsolated(this, id),
      frame: () => this._stats.frameCount,
      reportCaught: (err, hook, forced) => this._policy.reportCaught(err, hook, forced),
      publish: (event) => this._policy.publish(event),
    });
    this.disposables.add(
      "engine:memory",
      createDisposable(() => {
        this._memory.disposeAll();
      }),
    );
    this._loop = new EngineLoop({
      owner: engine,
      config: this,
      hooks: this.hooks,
      stats: this._stats,
      modules: this._wasmRunner,
      bridge: this._bridge,
      memory: this._memory,
      policy: this._policy,
      state: this._stateMachine,
      logger: this.logger,
    });
    this._serviceContainer.provide(
      "transform:2d",
      new TransformReader2DImpl({
        hooks: this.hooks,
        fixed: this._loop._fixed,
        isAlive: (id) => this._entities.isAlive(id),
        hasNode: (slot) => transformBridge(this._bridge).hasEntityTransform(slot) ?? false,
        isStopped: () => {
          const state = this._stateMachine.state;
          return state === "stopping" || state === "stopped";
        },
      }),
    );
    this._serviceContainer.provide(
      "transform:3d",
      new TransformReader3DImpl({
        hooks: this.hooks,
        fixed: this._loop._fixed,
        isAlive: (id) => this._entities.isAlive(id),
        hasNode: (slot) => transformBridge(this._bridge).transform3dHas(slot) ?? false,
        isStopped: () => {
          const state = this._stateMachine.state;
          return state === "stopping" || state === "stopped";
        },
        physicsHz: () => this.physicsHz,
      }),
    );
    if (__GWEN_DEV__) {
      engineDev().attach({
        engine,
        bridge: this._bridge,
        entities: this._entities,
        subscribe: (name, fn) => hookEngineListener(this.hooks, name, fn),
        debug: this.debug,
        maxPageSize: opts.introspection?.maxPageSize ?? GWEN_INTROSPECTION_DEFAULT_MAX_PAGE,
        state: () => this._stateMachine.state,
        frameCount: () => this._stats.frameCount,
        entityCount: () => this._entities.count(),
        plugins: () => this._pluginRegistry.list(),
        isolated: (id) => isIsolated(this, id),
        serviceKeys: () => this._serviceContainer.keys(),
        serviceOwner: (key) => this._pluginRegistry.ownerOfService(key) ?? null,
        components: () => componentListing(engine),
        hooks: () => listHookCounts(this.hooks),
        onStop: (label, undo) => {
          this.disposables.add(label, createDisposable(undo));
        },
        provide: (service) => {
          this._serviceContainer.provide("introspection", service);
        },
        named: (name) => this._pluginRegistry.pluginNamed(name),
        ownedKeys: (name) =>
          this._serviceContainer
            .keys()
            .filter((key) => this._pluginRegistry.ownerOfService(key) === name),
      });
    }
    this._policy.attach();
    this._rememberInternals(engine);
    bindEngineOnHooks(engine, this.hooks);
    stringPoolFor(engine);
  }

  /**
   * Slot flag used by actor pools. Not a component and not on {@link GwenEngine}.
   * Returns false when `id` is not alive, without changing state.
   * @internal
   */
  _setEntityDormant(id: EntityId, dormant: boolean): boolean {
    return this._entities.setDormant(id, dormant);
  }

  private _rememberInternals(key: object): void {
    rememberEngineInternals(key, {
      setDormant: (id, dormant) => this._setEntityDormant(id, dormant),
      queryIds: (components) => this._entities.resolveIds(components),
      structuralCompares: () => this._entities.readStructuralCompares(),
      loopDepth: () => this._entities.readLoopDepth(),
      flushing: () => this._entities.readFlushing(),
      inFrame: () => this._loop.inFrame,
      whenIdle: () => this._loop.whenIdle(),
      publishTransforms: () => updateTransformsReported(this._bridge, this._policy),
      holdsPlugin: (plugin) => this._pluginRegistry.pluginNamed(plugin.name) === plugin,
      reportTeardown: (plugin, error) => this._policy.reportTeardown(plugin, error),
    });
  }
}
