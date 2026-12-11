/**
 * Implements the actor system: a composable, instance-based alternative to
 * `defineSystem()`. Each actor owns its own ECS entity, runs lifecycle hooks
 * per instance, and exposes a public API for inter-actor communication.
 *
 * Architecture:
 * - `defineActor(prefab, factory)` → `ActorDefinition` (plugin + instance registry)
 * - `spawn(props?)` creates an entity, runs the factory inside both the actor
 *   context and the system context, then calls `_start` callbacks. Inside an
 *   open chunk loop both wait until the loop ends and the entity exists.
 * - `despawn(entityId)` despawns the children, calls `_destroy`, runs event cleanups, then destroys
 *   the entity; a child that throws stops none of it: the first error is rethrown at the end, later
 *   ones are logged.
 * - Lifecycle composables (`onStart`, `onDestroy`) read from the
 *   module-level actor context set during `spawn`.
 * - Frame-phase composables (`onUpdate`, `onBeforeUpdate`, `onAfterUpdate`,
 *   `onRender`) work via `GwenScope.current()` unified context system.
 *
 * @example
 * ```typescript
 * export const EnemyActor = defineActor(EnemyPrefab, (props: { hp: number }) => {
 *   onStart(() => console.log('enemy spawned'))
 *   onDestroy(() => console.log('enemy destroyed'))
 *   onUpdate((dt) => { ... })
 *   return { takeDamage: (amount: number) => { ... } }
 * })
 *
 * // In a system:
 * await engine.use(EnemyActor._plugin)
 * const id = EnemyActor._plugin.spawn({ hp: 100 })
 * // later...
 * EnemyActor._plugin.despawn(id)
 * ```
 */

import {
  engineContext,
  GwenContextError,
  GwenContextErrorCodes,
  useEngine,
} from "../../engine/context.js";
import { unwrapEngine } from "../../engine/engine-local.js";
import { uncheckedAt } from "@gwenjs/kit";
import { queuePrefabInstantiate } from "../../engine/hook-dispatch.js";
import { afterPendingEntityOps } from "../../engine/engine-entities.js";
import { isChunkLoopOpen } from "../../engine/engine-internals.js";
import { createDisposable } from "../../disposable.js";
import type { GwenEngine, GwenEngineInstanceFacet } from "../../engine/types/engine";
import type { GwenEngineBase } from "@gwenjs/schema";
import type { EntityId } from "../../engine/engine-api";
import type { ComponentDef } from "../../system/runtime/define-system";
import { GwenError } from "@gwenjs/schema";
import { GwenActorError, ActorErrorCodes, CoreErrorCodes } from "../../engine/engine-errors";
import type { GwenPluginEngine, IGwenLogger } from "@gwenjs/schema";
import type {
  ActorDefinition,
  ActorInstance,
  ActorPlugin,
  PrefabDefinition,
  VoidFn,
} from "./types";
import { ScopedHookable } from "../../hooks/scoped-hookable";
import { createEngineLocal, popEngine, pushEngine } from "../../engine/engine-local";
import { ContextSlot } from "../../engine/context-slot";
import { GwenScope } from "../../context/scope.js";
import { HOT_ACTOR, type HotActorControl, type RespawnResult } from "../../hmr/actor-installs.js";
import { HOT_ACTOR_OWNER } from "../../hmr/scene-installs.js";
import { targetFromScopeMeta } from "../../engine/error-isolation.js";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";

// ─── Module-level actor context ───────────────────────────────────────────────

/**
 * Snapshot of a single actor spawn context: the three values that composables
 * read during a `defineActor()` factory call.
 *
 * Storing them as one object prevents partial-save bugs where only one or two
 * variables are restored after a throwing factory.
 *
 * @internal
 */
export interface ActorContext {
  entityId: EntityId;
  instance: ActorInstance<unknown>;
  engine: GwenEngine;
}

/**
 * Slot containing the active actor context, or `null` when no factory is running.
 * Updated atomically via {@link ContextSlot.run}.
 * @internal
 */
const _actorCtx = new ContextSlot<ActorContext>();

/**
 * Maps ActorInstance to its GwenScope for cleanup during despawn.
 * @internal
 */
const _actorScopes = new WeakMap<ActorInstance<unknown>, GwenScope>();

export interface ActorTables {
  actors: Map<EntityId, ActorPlugin<unknown>>;
  instances: Map<EntityId, ActorInstance<unknown>>;
  owners: Map<EntityId, EntityId>;
  poolRelease: Map<EntityId, (id: EntityId) => void>;
}

const actorTables = createEngineLocal<ActorTables>(() => ({
  actors: new Map(),
  instances: new Map(),
  owners: new Map(),
  poolRelease: new Map(),
}));

/** Actor lookup tables for one engine. Entity ids are not unique across engines. */
export function actorTablesFor(engine: GwenPluginEngine): ActorTables {
  return actorTables.get(engine);
}

/**
 * Id and name of the actor that owns `entityId` on `engine`.
 * `undefined` when no instance is stored. `peek` does not create a table,
 * so a stopped engine returns `undefined`. An empty `meta.name` falls back
 * to the scope id, the same rule as `targetFromScopeMeta`.
 * @internal
 */
export function actorIdentityFor(
  engine: GwenPluginEngine,
  entityId: EntityId,
): { readonly id: string; readonly name: string } | undefined {
  const instance = actorTables.peek(engine)?.instances.get(entityId);
  const scope = instance === undefined ? undefined : _actorScopes.get(instance);
  if (scope === undefined) return undefined;
  const { id, name } = scope.meta;
  return { id, name: name !== undefined && name.length > 0 ? name : id };
}

/**
 * `ActorDefinition._instances` view.
 * Each engine has its own bucket. The same entity id on two engines does not collide.
 */
export class DefinitionInstances<API> extends Map<EntityId, ActorInstance<API>> {
  constructor(
    private readonly buckets: WeakMap<GwenEngineInstanceFacet, Map<EntityId, ActorInstance<API>>>,
    private readonly engines: Set<GwenEngineInstanceFacet>,
  ) {
    super();
  }

  /**
   * Current engine only. One installed engine is used when none is current.
   *
   * @throws {GwenContextError} When no engine is current and the actor is
   *   installed on two or more engines: the read would have no owner.
   */
  private bucket(): Map<EntityId, ActorInstance<API>> | undefined {
    const current = engineContext.tryUse();
    if (current) return this.buckets.get(unwrapEngine(current));
    if (this.engines.size > 1) {
      throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ENGINE_CONTEXT, "Actor.spawn", {
        hint: __GWEN_DEV__
          ? "An actor installed on several engines was read with no engine current.\n" +
            "  read it inside engine.run(), or through a useActor() handle.\n" +
            "  A useActor() handle's count() and getAll() follow this rule too: call them inside engine.run()."
          : undefined,
      });
    }
    for (const engine of this.engines) return this.buckets.get(engine);
    return undefined;
  }

  private lookup(id: EntityId): ActorInstance<API> | undefined {
    return this.bucket()?.get(id);
  }

  override get(id: EntityId): ActorInstance<API> | undefined {
    return this.lookup(id);
  }

  override has(id: EntityId): boolean {
    return this.lookup(id) !== undefined;
  }

  override get size(): number {
    return this.bucket()?.size ?? 0;
  }

  override delete(id: EntityId): boolean {
    return this.bucket()?.delete(id) ?? false;
  }

  override set(id: EntityId, value: ActorInstance<API>): this {
    this.bucket()?.set(id, value);
    return this;
  }

  override clear(): void {
    this.bucket()?.clear();
  }

  override forEach(
    callback: (
      value: ActorInstance<API>,
      key: EntityId,
      map: Map<EntityId, ActorInstance<API>>,
    ) => void,
    thisArg?: unknown,
  ): void {
    const bucket = this.bucket();
    if (!bucket) return;
    for (const [key, value] of bucket) callback.call(thisArg, value, key, this);
  }

  override [Symbol.iterator](): MapIterator<[EntityId, ActorInstance<API>]> {
    return this.entries();
  }

  override *keys(): MapIterator<EntityId> {
    const bucket = this.bucket();
    if (bucket) yield* bucket.keys();
  }

  override *values(): MapIterator<ActorInstance<API>> {
    const bucket = this.bucket();
    if (bucket) yield* bucket.values();
  }

  override *entries(): MapIterator<[EntityId, ActorInstance<API>]> {
    const bucket = this.bucket();
    if (bucket) yield* bucket.entries();
  }
}

// ─── Actor context helpers ────────────────────────────────────────────────────

/**
 * Returns the entity ID of the actor currently being spawned.
 *
 * @param composable - Public name reported when no actor factory is current.
 * @returns The active actor's entity ID as a `EntityId`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` when no actor is current.
 * @internal
 */
export function _getActorEntityId(composable: string): EntityId {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, composable);
  }
  return ctx.entityId;
}

/**
 * Returns the ECS entity ID of the actor currently being set up.
 *
 * Call this inside a `defineActor()` factory (or inside a composable called
 * from one) to obtain the `EntityId` identifier that uniquely names this actor
 * instance in the ECS world. The value is stable for the entire lifetime of
 * the actor — from spawn to despawn.
 *
 * ### When to use
 *
 * Use `useEntityId()` when a composable needs to key a per-instance resource
 * to the specific actor being spawned. The canonical example is a renderer
 * composable that must allocate a unique slot:
 *
 * ```ts
 * // Composable for a renderer plugin
 * export function useSprite(src: string): SpriteHandle {
 *   const id = useEntityId()
 *   const service = useService('renderer:canvas')
 *   const sprite = service.allocateSprite(String(id), src)
 *   onCleanup(() => sprite.destroy())
 *   return sprite
 * }
 * ```
 *
 * For singleton actors (HUD, score display…) a plain static string key is
 * simpler and preferred:
 *
 * ```ts
 * // ✅ Singleton — static key is clearest
 * export const HudActor = defineActor(HudPrefab, () => {
 *   const hud = useHTML('hud', 'score')
 * })
 *
 * // ✅ Multiple instances — entity ID guarantees a unique slot per actor
 * export const EnemyActor = defineActor(EnemyPrefab, () => {
 *   const id = useEntityId()
 *   const label = useHTML('ui', String(id))
 * })
 * ```
 *
 * ### Context requirement
 *
 * `useEntityId()` must be called during the **setup phase** of a
 * `defineActor()` factory — i.e., at the top level of the factory function,
 * not inside `onStart`, `onUpdate`, or other callbacks. Violating this throws
 * at runtime.
 *
 * @param composable - Public name reported when no actor factory is current.
 *   Defaults to `useEntityId`.
 * @returns The `EntityId` entity ID for the actor being set up.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` when called outside a `defineActor()` factory.
 *   The error names `composable`.
 */
export function useEntityId(composable?: string): EntityId {
  return _getActorEntityId(composable ?? "useEntityId");
}

/**
 * The entity id of the actor whose factory is running, or `undefined` when none is.
 * A system, a call with no engine, and a call after the factory has returned all
 * get `undefined`. This never throws.
 *
 * @returns The active actor's entity ID, or `undefined` outside a `defineActor()` factory.
 */
export function tryUseEntityId(): EntityId | undefined {
  return _actorCtx.get()?.entityId;
}

/**
 * Returns the full actor context (entityId + instance + engine) for the currently
 * spawning actor, or `null` if no factory is running.
 *
 * @internal Used by composables that need access to the full actor context.
 */
export function _getActorContext(): {
  entityId: EntityId;
  instance: ActorInstance<unknown>;
  engine: GwenEngine;
} | null {
  return _actorCtx.get();
}

/**
 * Returns the engine of the actor currently being spawned.
 *
 * @param composable - Public name reported when no actor factory is current.
 * @returns The active engine.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` when no actor is current.
 * @internal
 */
export function _getActorEngine(composable: string): GwenEngine {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, composable);
  }
  return ctx.engine;
}

// ─── Actor-level lifecycle composables ────────────────────────────────────────

/**
 * Registers a callback to run **once**, right after the factory. Inside an open
 * chunk loop it runs when the outermost loop closes.
 *
 * Must be called synchronously inside a {@link defineActor} factory function.
 *
 * @param fn - The callback to invoke on actor start.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 *
 * @example
 * ```typescript
 * defineActor(MyPrefab, () => {
 *   onStart(() => console.log('actor started'))
 * })
 * ```
 */
export function onStart(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onStart");
  }
  ctx.instance._start.push(fn);
}

/**
 * Registers a callback to run **once** when the actor is despawned.
 *
 * Must be called synchronously inside a {@link defineActor} factory function.
 *
 * @param fn - The callback to invoke on actor destruction.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 *
 * @example
 * ```typescript
 * defineActor(MyPrefab, () => {
 *   onDestroy(() => console.log('actor destroyed'))
 * })
 * ```
 */
export function onDestroy(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onDestroy");
  }
  ctx.instance._destroy.push(fn);
}

/**
 * Registers a callback invoked when this actor instance is returned to a pool
 * via `pool.release(id)`. Use it to clean up external state such as physics
 * bodies, audio, or tweens. Not called by `despawn()`. Also called, after
 * `onDisable`, when a reuse fails because an `onReset` or `onEnable` callback threw.
 * One that throws during a release flushed by `pool.release()` stops neither the other
 * callbacks nor that release.
 *
 * Must be called synchronously inside a `defineActor()` factory function.
 *
 * @param fn - Callback invoked on pool release.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 */
export function onRelease(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onRelease");
  }
  ctx.instance._release.push(fn);
}

/**
 * Registers a callback invoked when this actor instance is reacquired from a
 * pool via `pool.acquire(props)`. Use it to reset component data and any
 * internal state using the new props. Called after component defaults, then
 * prefab defaults, are written into the existing components automatically.
 * If it throws, `acquire()` runs `onDisable` then `onRelease`, puts the slot back
 * dormant and rethrows the error.
 *
 * Must be called synchronously inside a `defineActor()` factory function.
 *
 * @param fn - Callback receiving the new props passed to `acquire()`.
 * @template Props - The props type inferred from `defineActor`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 */
export function onReset<Props = unknown>(fn: (props: Props) => void): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onReset");
  }
  ctx.instance._reset.push(fn as (props: unknown) => void); // boundary: the instance registry erases the Props type of reset callbacks
}

/**
 * Registers a callback fired when this actor's scope is resumed — either
 * because the actor was re-acquired from a pool via `pool.acquire()` or
 * because `scope.resume()` was called explicitly.
 *
 * Use this to reset visual or audio state when a pooled actor becomes active
 * again. Called after `onReset` when re-acquiring from a pool. If it throws,
 * `acquire()` runs `onDisable` then `onRelease`, puts the slot back dormant and
 * rethrows the error.
 *
 * Must be called synchronously inside a `defineActor()` factory function.
 *
 * @param fn - Callback invoked when the actor is enabled.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 */
export function onEnable(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onEnable");
  }
  ctx.instance._enable.push(fn);
}

/**
 * Registers a callback fired when this actor's scope is paused — either
 * because the actor was returned to a pool via `pool.release()` or because
 * `scope.pause()` was called explicitly.
 *
 * Use this to clean up or hide visual state when a pooled actor becomes
 * dormant. Called before `onRelease` when releasing to a pool, and when a reuse
 * fails because an `onReset` or `onEnable` callback threw. One that throws during
 * a release flushed by `pool.release()` stops neither the other callbacks nor that release.
 *
 * Must be called synchronously inside a `defineActor()` factory function.
 *
 * @param fn - Callback invoked when the actor is disabled.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside an active actor factory.
 */
export function onDisable(fn: VoidFn): void {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "onDisable");
  }
  ctx.instance._disable.push(fn);
}

// ─── defineActor ─────────────────────────────────────────────────────────────

// ─── Module-level plugin name counter ─────────────────────────────────────────

/**
 * Monotonically-increasing counter used to generate unique plugin names for
 * `defineActor()` calls that do not provide an explicit name.
 *
 * The Vite transform injects the exported variable name as the first argument
 * automatically. In test environments or plain Node.js, the counter produces
 * stable names (`actor-1`, `actor-2`, …) that are unique per call site,
 * preventing `engine.use()` deduplication from silently discarding plugins.
 *
 * @internal
 */
let _actorPluginCounter = 0;

/**
 * Optional configuration for {@link defineActor}.
 *
 * @template Props     - Props type forwarded to `spawn()`.
 * @template PublicAPI - Public API type returned by the factory.
 */
export interface DefineActorOptions<
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  Props,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  PublicAPI,
> {
  /**
   * Child actor definitions this actor's factory depends on via `useActor()`.
   *
   * When provided, `useActor()` will register the corresponding plugins
   * automatically — exactly as the `@gwenjs/vite` transform does at build time.
   * Use this in test environments or any context where the Vite transform is
   * not active, to prevent silent dependency-registration mismatches between
   * development and test runs.
   *
   * @example
   * ```ts
   * export const EnemyActor = defineActor(EnemyPrefab, (props) => {
   *   const bullet = useActor(BulletActor);
   *   // ...
   * }, { deps: [BulletActor] });
   * ```
   */
  deps?: ActorDefinition<unknown, unknown>[];
}

/** The arguments of `defineActor` do not hold a prefab followed by a factory. */
function incompleteActorDefinition(name: string | undefined): GwenError {
  return new GwenError(
    CoreErrorCodes.DEFINITION_INCOMPLETE,
    `defineActor(${name === undefined ? "" : `"${name}", `}prefab, factory) needs a prefab, then a factory function.`,
    { composable: "defineActor" },
  );
}

/**
 * Defines an actor type: a composable, instance-based game object backed by a
 * single ECS entity per instance.
 *
 * @overload
 * Explicit name form — use without the Vite plugin (tests, Node.js scripts).
 * @param name    - Unique plugin name. Must be distinct across all `defineActor()` calls
 *                  registered with the same engine.
 * @param prefab  - Prefab defining the ECS component layout for this actor.
 * @param factory - Per-instance setup function. May register lifecycle callbacks
 *                  and return a public API object.
 * @param options - Optional configuration. Pass `{ deps: [...] }` to declare
 *                  child actor dependencies explicitly.
 * @throws {GwenError} code `CORE:DEFINITION_INCOMPLETE` when the arguments do not hold a prefab
 *                  followed by a factory function. Before this check the call returned and the
 *                  spawn failed later.
 */
export function defineActor<PublicAPI>(
  prefab: PrefabDefinition<readonly ComponentDef[]>,
  factory: () => PublicAPI,
  options?: DefineActorOptions<void, PublicAPI>,
): ActorDefinition<void, PublicAPI>;
export function defineActor<Props, PublicAPI>(
  prefab: PrefabDefinition<readonly ComponentDef[]>,
  factory: (props: Props) => PublicAPI,
  options?: DefineActorOptions<Props, PublicAPI>,
): ActorDefinition<Props, PublicAPI>;
export function defineActor<PublicAPI>(
  name: string,
  prefab: PrefabDefinition<readonly ComponentDef[]>,
  factory: () => PublicAPI,
  options?: DefineActorOptions<void, PublicAPI>,
): ActorDefinition<void, PublicAPI>;
export function defineActor<Props, PublicAPI>(
  name: string,
  prefab: PrefabDefinition<readonly ComponentDef[]>,
  factory: (props: Props) => PublicAPI,
  options?: DefineActorOptions<Props, PublicAPI>,
): ActorDefinition<Props, PublicAPI>;
export function defineActor<Props, PublicAPI>(
  nameOrPrefab: string | PrefabDefinition<readonly ComponentDef[]>,
  prefabOrFactory:
    | PrefabDefinition<readonly ComponentDef[]>
    | ((props: Props) => PublicAPI)
    | (() => PublicAPI),
  factoryOrOptions?:
    | ((props: Props) => PublicAPI)
    | (() => PublicAPI)
    | DefineActorOptions<Props, PublicAPI>,
  maybeOptions?: DefineActorOptions<Props, PublicAPI>,
): ActorDefinition<Props, PublicAPI> {
  let pluginName: string;
  let prefab: PrefabDefinition<readonly ComponentDef[]>;
  let factory: ((props: Props) => PublicAPI) | (() => PublicAPI);
  let options: DefineActorOptions<Props, PublicAPI> | undefined;
  if (typeof nameOrPrefab === "string") {
    if (typeof prefabOrFactory === "function" || typeof factoryOrOptions !== "function") {
      throw incompleteActorDefinition(nameOrPrefab);
    }
    pluginName = nameOrPrefab;
    prefab = prefabOrFactory;
    factory = factoryOrOptions;
    options = maybeOptions;
  } else {
    if (typeof prefabOrFactory !== "function" || typeof factoryOrOptions === "function") {
      throw incompleteActorDefinition(undefined);
    }
    pluginName = `actor-${++_actorPluginCounter}`;
    prefab = nameOrPrefab;
    factory = prefabOrFactory;
    options = factoryOrOptions;
  }
  const _buckets = new WeakMap<GwenEngine, Map<EntityId, ActorInstance<PublicAPI>>>();
  const _engines = new Set<GwenEngine>();
  const _instances = new DefinitionInstances<PublicAPI>(_buckets, _engines);

  function bucketFor(engine: GwenEngine): Map<EntityId, ActorInstance<PublicAPI>> {
    const existing = _buckets.get(engine);
    if (existing) return existing;
    const created = new Map<EntityId, ActorInstance<PublicAPI>>();
    _buckets.set(engine, created);
    return created;
  }

  function resolveEngine(): GwenEngine {
    const current = engineContext.tryUse();
    if (current) {
      const real = unwrapEngine(current);
      if (_engines.has(real)) return real;
    } else if (_engines.size === 1) {
      for (const only of _engines) return only;
    }
    throw new GwenActorError(
      ActorErrorCodes.PLUGIN_NOT_READY,
      "Spawn was called before the actor plugin was installed.",
      {
        composable: "Actor.spawn",
        hint: __GWEN_DEV__
          ? "Call engine.use(plugin) before spawn(). Inside defineScene(), spawn from onEnter. A system that spawns also needs useActor in the scene factory. Two engines need spawn() inside engine.run() of the engine that installed the actor."
          : undefined,
      },
    );
  }

  function engineOwning(entityId: EntityId): GwenEngine | null {
    const current = engineContext.tryUse();
    if (current) {
      const real = unwrapEngine(current);
      return _buckets.get(real)?.has(entityId) ? real : null;
    }
    if (_engines.size !== 1) return null;
    for (const engine of _engines) {
      if (_buckets.get(engine)?.has(entityId)) return engine;
    }
    return null;
  }
  /** Logger scoped to this actor — set in `setup()`, used for cleanup error reporting. */
  let _log: IGwenLogger | null = null;

  /** Register the instance on this engine only. */
  function registerInstance(engine: GwenEngine, instance: ActorInstance<PublicAPI>): void {
    const { entityId } = instance;
    bucketFor(engine).set(entityId, instance);

    // Per-engine lookup tables for useChildren() cascade.
    // A freshly spawned entity is never owned or pooled on this engine.
    // A caller such as useChildren().add() sets the owner right after spawn returns.
    const tables = actorTablesFor(engine);
    tables.owners.delete(entityId);
    tables.poolRelease.delete(entityId);
    tables.actors.set(entityId, _plugin as ActorPlugin<unknown>); // boundary: the per-engine tables erase the Props and PublicAPI types
    tables.instances.set(entityId, instance as ActorInstance<unknown>); // boundary: the per-engine tables erase the Props and PublicAPI types
  }

  /**
   * Run the factory with this actor's engine current, even when another engine
   * is already current, then fire the `_start` callbacks.
   * A factory or an `onStart` that throws rolls the spawn back, then the error goes on unchanged.
   */
  function startInstance(
    engine: GwenEngine,
    instance: ActorInstance<PublicAPI>,
    actorScope: GwenScope,
    props: Props | undefined,
  ): void {
    let api: PublicAPI | undefined;
    const previousEngine = pushEngine(engine);
    try {
      _actorCtx.run({ entityId: instance.entityId, instance, engine }, () => {
        actorScope.run(() => {
          api = (factory as (props?: Props) => PublicAPI)(props); // boundary: spawn passes undefined when Props is void, which the generic factory type cannot express
        });
      });
    } catch (error) {
      abortSpawn(engine, instance);
      throw error;
    } finally {
      popEngine(engine, previousEngine);
    }

    instance.api = api;
    instance._pending = false;

    try {
      for (let i = 0; i < instance._start.length; i++) {
        uncheckedAt(instance._start, i)();
      }
    } catch (error) {
      // The next onStart callbacks are skipped.
      abortSpawn(engine, instance);
      throw error;
    }
    instance._start = [];
  }

  /**
   * Undo a spawn whose factory or `onStart` threw: same teardown as despawn().
   * A failure here is logged, so the caller still gets the original error.
   */
  function abortSpawn(engine: GwenEngine, instance: ActorInstance<PublicAPI>): void {
    // Already torn down: the actor despawned itself before it threw.
    if (!_actorScopes.has(instance)) return;
    // Child despawn resolves the current engine, and a deferred start has none.
    const previousEngine = pushEngine(engine);
    try {
      teardown(engine, instance);
    } catch (error) {
      _log?.error("spawn rollback threw", { error: String(error) });
    } finally {
      popEngine(engine, previousEngine);
    }
  }

  /**
   * Despawn every child of `instance`, each in its own try, so a throw stops neither the other
   * children nor the parent. A pooled child is released, unless its factory is still deferred.
   * Returns the first error only when one threw; the later ones are logged with `message`.
   */
  function despawnChildren(
    engine: GwenEngine,
    instance: ActorInstance<PublicAPI>,
    message: string,
  ): { error: unknown } | undefined {
    const children = instance._children;
    if (children === undefined) return undefined;
    const childIds = [...children];
    children.clear(); // relinquish ownership before children despawn
    const { actors, owners, poolRelease, instances } = actorTablesFor(engine);
    let failure: { error: unknown } | undefined;
    for (let i = 0; i < childIds.length; i++) {
      const childId = uncheckedAt(childIds, i);
      try {
        const release = poolRelease.get(childId);
        if (release && instances.get(childId)?._pending !== true) {
          // A released child lives on: the next owner must not see this parent as its owner.
          owners.delete(childId);
          release(childId);
        } else actors.get(childId)?.despawn(childId);
      } catch (error) {
        if (failure) logDespawnError(instance, message, error);
        else failure = { error };
      }
    }
    return failure;
  }

  function logDespawnError(
    instance: ActorInstance<PublicAPI>,
    message: string,
    error: unknown,
  ): void {
    _log?.error(message, {
      actorName: pluginName,
      entityId: String(instance.entityId),
      error: String(error),
    });
  }

  // ─── spawn ───────────────────────────────────────────────────────────────

  function spawn(props?: Props): EntityId {
    const engine = resolveEngine();

    // 1. Create the ECS entity.
    const entityId = engine.createEntity();

    // 2. Add prefab components with their declared defaults.
    //    No instance exists yet: a failure only destroys the entity.
    try {
      for (let i = 0; i < prefab.components.length; i++) {
        const entry = uncheckedAt(prefab.components, i);
        engine.addComponent(entityId, entry.def, entry.defaults);
      }
    } catch (error) {
      engine.destroyEntity(entityId);
      throw error;
    }

    queuePrefabInstantiate(engine, entityId, prefab.extensions);

    // 3. Build a blank instance.
    const instance: ActorInstance<PublicAPI> = {
      entityId,
      _scope: new ScopedHookable(engine.hooks),
      _start: [],
      _destroy: [],
      _enable: [],
      _disable: [],
      _release: [],
      _reset: [],
      _pending: false,
      api: undefined,
    };
    // Dev only: a hot swap runs the new factory with these props.
    if (__GWEN_DEV__) instance._props = props;

    // 4. Create the actor scope (Phase 4 — GwenScope.current() support).
    // Pass instance._scope as the custom hookable so that hooks registered
    // via useHook() use the same _scope, enabling dormancy via pause/resume.
    const actorScope = new GwenScope(
      engine,
      {
        type: "actor",
        name: pluginName,
        entityId: instance.entityId,
      },
      null,
      instance._scope,
    );
    _actorScopes.set(instance, actorScope);

    // 5. Inside an open chunk loop the entity exists only once the loop ends.
    //    Register now so despawn and count() see the actor, run the factory later.
    if (isChunkLoopOpen(engine)) {
      instance._pending = true;
      registerInstance(engine, instance);
      afterPendingEntityOps(engine, () => {
        // Despawned before the loop ended: no factory, no onStart.
        if (bucketFor(engine).get(entityId) !== instance) return;
        startInstance(engine, instance, actorScope, props);
      });
      return entityId;
    }
    startInstance(engine, instance, actorScope, props);
    registerInstance(engine, instance);

    return entityId;
  }

  // ─── despawn ─────────────────────────────────────────────────────────────

  function despawn(entityId: EntityId): void {
    const engine = engineOwning(entityId);
    const instance = engine ? _buckets.get(engine)?.get(entityId) : undefined;
    if (!instance || !engine) return;
    teardown(engine, instance);
  }

  /**
   * Despawn an instance: used by despawn() and by a spawn that failed (registered or not).
   * A child or a cleanup that throws still lets the other children, the entity and the tables go,
   * then the first error goes on (children first, then the own cleanup); later ones are logged.
   */
  function teardown(engine: GwenEngine, instance: ActorInstance<PublicAPI>): void {
    const { entityId } = instance;

    // ── Children cascade ────────────────────────────────────────────────────
    // Cascade to all owned children before removing from registries: a plain child is despawned,
    // a pooled child goes back to its pool.
    let failure =
      instance._children !== undefined && instance._children.size > 0
        ? despawnChildren(engine, instance, "child despawn threw during despawn")
        : undefined;

    // 1. Remove from registries FIRST (re-entrancy guard).
    _buckets.get(engine)?.delete(entityId);
    instance._pending = false;

    // 2. Call onDestroy callbacks.
    for (let i = 0; i < instance._destroy.length; i++) {
      try {
        uncheckedAt(instance._destroy, i)();
      } catch (e) {
        _log?.error("onDestroy threw during despawn", { error: String(e) });
      }
    }

    // Leave the scope table before any cleanup runs: abortSpawn reads it to skip a second teardown.
    const actorScope = _actorScopes.get(instance);
    _actorScopes.delete(instance);
    try {
      // 3. Dispose the scope — unregisters all engine:update/render/etc handlers.
      instance._scope.dispose();

      // 4. Dispose the GwenScope (Phase 4). A cleanup that throws stops nothing: the first error is rethrown by dispose.
      actorScope?.dispose();
    } catch (error) {
      // Logged when a child error came first, else this one is rethrown.
      if (failure) logDespawnError(instance, "cleanup threw during despawn", error);
      else failure = { error };
    } finally {
      // 5. Destroy the ECS entity, even when a cleanup threw.
      engine.destroyEntity(entityId);

      // ── Registry cleanup ──────────────────────────────────────────────────
      // Resolve parent link before deleting own entries (ownerId !== entityId — no conflict).
      const tables = engine ? actorTablesFor(engine) : undefined;
      const ownerId = tables?.owners.get(entityId);
      tables?.actors.delete(entityId);
      tables?.instances.delete(entityId);
      tables?.poolRelease.delete(entityId);

      if (ownerId !== undefined && tables) {
        tables.owners.delete(entityId);
        const ownerInstance = tables.instances.get(ownerId);
        ownerInstance?._children?.delete(entityId);
      }
    }
    if (failure) throw failure.error;
  }

  // ─── Plugin ───────────────────────────────────────────────────────────────

  const _plugin: ActorPlugin<Props> = {
    name: pluginName,

    setup(engine: GwenEngineBase): void {
      const real = useEngine();
      if (_engines.has(real)) {
        _log = engine.logger.child(`actor:${pluginName}`);
        return;
      }
      _engines.add(real);
      real.disposables.add(
        "actor-engine",
        createDisposable(() => {
          _engines.delete(real);
          _buckets.delete(real);
        }),
      );
      _log = engine.logger.child(`actor:${pluginName}`);
    },

    spawn,
    despawn,
  };

  // The Vite transform may later overwrite this with the injected array.
  // Explicit options take precedence during the current module evaluation.
  if (options?.deps !== undefined) {
    _plugin._deps = options.deps.map((d) => d._plugin);
  }

  const definition: ActorDefinition<Props, PublicAPI> = {
    plugin: _plugin,
    _plugin,
    _instances,
    _prefab: prefab,
    __actorName__: pluginName,
  };

  // Dev only: what a hot swap needs. A production build builds none of it.
  if (__GWEN_DEV__) {
    Object.defineProperty(_plugin, HOT_ACTOR_OWNER, { value: definition });
    /**
     * Retire a live instance: release a pooled child, despawn the others,
     * run `onDestroy`, drop its scope.
     * The entity and its components stay. The returned function builds the instance again.
     */
    const retire = (
      engine: GwenEngine,
      instance: ActorInstance<PublicAPI>,
    ): (() => RespawnResult) => {
      const { entityId } = instance;
      const dormant = instance._scope.paused;
      const previous = _actorScopes.get(instance);
      // Child despawn reads the current engine. With two engines and none current it does nothing.
      const previousEngine = pushEngine(engine);
      try {
        // Pooled children are released and the others despawned, as `despawn` does.
        // A child that throws stops nothing: its error goes on the bus, the swap goes on.
        if (instance._children !== undefined && instance._children.size > 0) {
          const failure = despawnChildren(engine, instance, "child despawn threw during hot swap");
          if (failure) emitHookFailure(engine, `actor:${pluginName}`, "hot-replace", failure.error);
        }
        for (let i = 0; i < instance._destroy.length; i++) {
          try {
            uncheckedAt(instance._destroy, i)();
          } catch (e) {
            _log?.error("onDestroy threw during hot swap", { error: String(e) });
          }
        }
        // A cleanup that throws stops nothing: the swap goes on and the error goes on the bus.
        try {
          instance._scope.dispose();
          previous?.dispose();
        } catch (error) {
          emitHookFailure(engine, `actor:${pluginName}`, "hot-replace", error);
        }
        instance._start = [];
        instance._destroy = [];
        instance._enable = [];
        instance._disable = [];
        instance._release = [];
        instance._reset = [];
        instance.api = undefined;
      } finally {
        popEngine(engine, previousEngine);
      }
      return () => {
        // Despawn during the swap drops this instance. Building it again would leave its hooks.
        if (_buckets.get(engine)?.get(entityId) !== instance) return { ok: true };
        const rebuildEngine = pushEngine(engine);
        try {
          instance._scope = new ScopedHookable(engine.hooks);
          if (dormant) instance._scope.pause();
          // A component the prefab gained is added; one it lost, or one already there, is left as is.
          for (const entry of prefab.components) {
            if (!engine.hasComponent(entityId, entry.def)) {
              engine.addComponent(entityId, entry.def, entry.defaults);
            }
          }
          const meta: { type: "actor"; name: string; entityId: EntityId; id?: string } = {
            type: "actor",
            name: pluginName,
            entityId,
          };
          if (previous !== undefined) meta.id = previous.meta.id;
          const actorScope = new GwenScope(engine, meta, null, instance._scope);
          _actorScopes.set(instance, actorScope);
          try {
            _actorCtx.run({ entityId, instance, engine }, () => {
              actorScope.run(() => {
                instance.api = (factory as (props?: Props) => PublicAPI)(instance._props as Props); // boundary: the stored props are the ones spawn or acquire passed to this definition
              });
            });
            // A dormant instance was started when it was spawned.
            if (!dormant) {
              for (let i = 0; i < instance._start.length; i++) uncheckedAt(instance._start, i)();
            }
            instance._start = [];
          } catch (error) {
            // The factory error stays the result: a cleanup that throws here goes on the bus.
            try {
              actorScope.dispose();
            } catch (cleanupError) {
              emitHookFailure(engine, `actor:${pluginName}`, "hot-replace", cleanupError);
            }
            return { ok: false, error, target: targetFromScopeMeta(actorScope.meta) };
          }
          return { ok: true };
        } finally {
          popEngine(engine, rebuildEngine);
        }
      };
    };
    /** Run the current body again on a live instance. The entity and its components stay. */
    const respawn = (engine: GwenEngine, instance: ActorInstance<PublicAPI>): RespawnResult =>
      retire(engine, instance)();

    const swapListeners = new Set<() => void>();
    // Unsubscribe closes over `cell`. `rehome` points it at the root set, so the drop still works.
    const cell = { set: swapListeners };
    const control: HotActorControl<Props, PublicAPI> = {
      definition,
      root: undefined,
      engines: () => Array.from(_engines),
      ids: (engine) => Array.from(_buckets.get(engine)?.keys() ?? []),
      body: () => ({ factory, prefab }),
      retarget(body) {
        factory = body.factory;
        prefab = body.prefab;
      },
      respawn(engine, id) {
        const instance = _buckets.get(engine)?.get(id);
        return instance === undefined ? { ok: true } : respawn(engine, instance);
      },
      retire(engine, id) {
        const instance = _buckets.get(engine)?.get(id);
        return instance === undefined ? () => ({ ok: true }) : retire(engine, instance);
      },
      listen(drop) {
        cell.set.add(drop);
        return () => {
          cell.set.delete(drop);
        };
      },
      notify() {
        for (const drop of Array.from(cell.set)) drop();
      },
      rehome(target) {
        target.absorb(cell);
      },
      absorb(foreign) {
        if (foreign.set === swapListeners) return;
        for (const drop of foreign.set) swapListeners.add(drop);
        foreign.set = swapListeners;
      },
    };
    Object.defineProperty(definition, HOT_ACTOR, { value: control });
  }

  return definition;
}
