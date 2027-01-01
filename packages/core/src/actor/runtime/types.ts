/**
 * @file Scene type definitions for the RFC-011 actor system.
 *
 * Exports shared callback types (`UpdateFn`, `RenderFn`, `VoidFn`) and the
 * core data structures (`ActorInstance`, `ActorPlugin`, `ActorDefinition`)
 * used by `defineActor`, `useActor`, and related composables.
 */

// packages/core/src/scene/types.ts
import type { GwenPlugin } from "../../engine/engine-types";
import type { DefineActorOptions } from "./define-actor";
import type { AnyPrefab, PrefabDefinition } from "./define-prefab";
import type { EntityId } from "../../engine/engine-api";
import type { ScopedHookable } from "../../hooks/scoped-hookable";
import type { ComponentDef } from "../../system/runtime/define-system";

// Prefab types live in core — re-exported here for convenience
export type { PrefabDefinition, PrefabEntries } from "./define-prefab";
// ─── Actor ────────────────────────────────────────────────────────────────────

declare const oneArg: unique symbol;

/**
 * Default of the unused second type argument of the `defineActor<PublicAPI>` overloads.
 *
 * @internal
 */
export interface OneArg {
  readonly [oneArg]: true;
}

/**
 * Prefab of those overloads. `G` holds another key, or `never` / `any` were given: the prefab is
 * `never`, so the call resolves on the `<Props, PublicAPI>` overload.
 *
 * @internal
 */
export type BarePrefab<G> = [keyof G] extends [typeof oneArg]
  ? PrefabDefinition<readonly ComponentDef[]>
  : never;

/** {@link BarePrefab}, for the overloads with no prefab: it guards their factory. @internal */
export type BareOnly<G> = [keyof G] extends [typeof oneArg] ? unknown : never;

/** `void` when `F` has no parameter. An optional or default-valued one keeps its type. */
export type FactoryProps<F extends () => unknown> =
  Parameters<F> extends [] ? void : Parameters<F>[0];

/** The arguments of a `defineActor()` call with no prefab. @internal */
export type ActorArgs<F, Props, PublicAPI> =
  | [factory: F, options?: DefineActorOptions<Props, PublicAPI>]
  | [name: string, factory: F, options?: DefineActorOptions<Props, PublicAPI>];

type Factory<Props, PublicAPI> = ((props: Props) => PublicAPI) | (() => PublicAPI);

/** The arguments of any `defineActor()` call, as the implementation reads them. @internal */
export type ActorCall<Props, PublicAPI> = [
  first: string | AnyPrefab | Factory<Props, PublicAPI>,
  second?: AnyPrefab | Factory<Props, PublicAPI> | DefineActorOptions<Props, PublicAPI> | undefined,
  third?: Factory<Props, PublicAPI> | DefineActorOptions<Props, PublicAPI> | undefined,
  fourth?: DefineActorOptions<Props, PublicAPI> | undefined,
];

/**
 * Frame-update callback invoked every simulation tick with the elapsed time.
 *
 * Registered via `onUpdate()`, `onBeforeUpdate()`, or `onAfterUpdate()` inside
 * a `defineActor()` factory. Each live actor instance receives a separate call
 * every frame.
 *
 * @param dt - Elapsed time since the last frame, in **seconds**.
 */
export type UpdateFn = (dt: number) => void;

/**
 * Render-phase callback invoked once per display frame.
 *
 * Registered via `onRender()` inside a `defineActor()` factory.
 * `alpha` is the interpolation factor: `1` when `physicsHz` is `0`,
 * and the leftover fraction of a fixed step otherwise.
 */
export type RenderFn = (alpha: number) => void;

/**
 * General-purpose no-argument, no-return callback.
 *
 * Used for actor lifecycle hooks that require no parameters, such as `onStart`
 * (called once, right after the factory; inside an open chunk loop, when the
 * outermost loop closes) and `onDestroy` (called once before
 * the actor's entity is removed from the ECS).
 */
export type VoidFn = () => void;

/**
 * Internal per-instance state tracked by the actor plugin for one spawned entity.
 *
 * Created during `spawn()` and populated by the actor factory via lifecycle
 * composables (`onStart`, `onUpdate`, `onDestroy`, etc.). The plugin iterates
 * these arrays every frame to dispatch callbacks in phase order.
 *
 * @template PublicAPI - The object returned by the actor factory and stored as `api`.
 * @internal
 */
export interface ActorInstance<PublicAPI> {
  /** ECS entity ID assigned to this instance at spawn time. */
  entityId: EntityId;
  /** Callbacks registered via `onStart()` — fired once, right after the factory; inside an open chunk loop, when the outermost loop closes. */
  _start: VoidFn[];
  /**
   * Callbacks registered via `onFactoryEnd()` — fired once, after the factory, before `_start`.
   * Absent until the first call, `undefined` once run.
   * @internal
   */
  _factoryEnd?: VoidFn[] | undefined;
  /**
   * The `ScopedHookable` that owns all frame-phase subscriptions for this instance.
   * Paused by the pool on release; resumed on acquire, and paused again if that reuse throws;
   * disposed on despawn.
   * @internal
   */
  _scope: ScopedHookable;
  /**
   * On a pooled instance only: `true` while it sleeps in its pool. A pause of the game or of the
   * actor does not set it.
   * @internal
   */
  _asleep?: boolean;
  /** Callbacks registered via `onDestroy()` — fired once immediately before despawn. */
  _destroy: VoidFn[];
  /**
   * Callbacks registered via `onEnable()` — fired on pool re-acquire. Not called on initial
   * spawn, nor by `scope.resume()`. A `useStates()` state removes its own when it ends.
   * A throw on pool re-acquire puts the slot back dormant.
   * @internal
   */
  _enable: VoidFn[];
  /**
   * Callbacks registered via `onDisable()` — fired on pool release, and when a pool re-acquire
   * throws. Not called by `scope.pause()`. A `useStates()` state removes its own when it ends.
   * A release flushed by `pool.release()` runs each one in its own `try`.
   * @internal
   */
  _disable: VoidFn[];
  /**
   * Callbacks registered via `onRelease()` — fired on pool release, and after `_disable`
   * when a pool re-acquire throws. Not called by `despawn()`. A release flushed by
   * `pool.release()` runs each one in its own `try`.
   * @internal
   */
  _release: VoidFn[];
  /**
   * Callbacks registered via `onReset()` — fired on pool re-acquire with new props.
   * A throw puts the slot back dormant.
   * @internal
   */
  _reset: ((props: unknown) => void)[];
  /**
   * Entity IDs of owned child actors registered via `useChildren()`.
   * `undefined` when `useChildren()` was never called — zero overhead.
   * A pool release handles each child in its own `try`: a throw stops neither the others nor it.
   * A despawn does the same: a child that throws stops neither the other children nor the parent.
   * @internal
   */
  _children?: Set<EntityId>;
  /**
   * Props the instance was spawned or last acquired with. Written in a dev build only, so a hot
   * swap can run the new factory with them. Always `undefined` in a production build.
   * @internal
   */
  _props?: unknown;
  /**
   * `true` while the factory waits for the outermost open chunk loop to close. `false` once the
   * factory has run and once the instance is despawned. Readers that promise the API throw
   * `CORE:ACTOR_SPAWN_PENDING` while it is `true`.
   * @internal
   */
  _pending: boolean;
  /**
   * Public API returned by the factory.
   * `undefined` until the factory returns, including while the factory itself runs.
   */
  api: PublicAPI | undefined;
}

/**
 * Actor plugin that extends {@link GwenPlugin} with `spawn` and `despawn` methods.
 *
 * These methods are not part of the standard `GwenPlugin` interface; they are
 * exposed here for internal use by `defineActor` and `useActor`.
 *
 * @template Props - The props type accepted by `spawn`.
 */
export interface ActorPlugin<Props> extends GwenPlugin {
  /**
   * Spawn a new actor instance.
   *
   * When `Props` is `void` no argument is needed.
   * When `Props` is a concrete type the props argument is required.
   *
   * @returns The branded {@link EntityId} of the spawned instance.
   */
  spawn(...args: Props extends void ? [] : [props: Props]): EntityId;

  /**
   * Despawn the actor instance associated with the given entity ID.
   * A child that throws stops neither the other children nor the instance (`onDestroy`, scope
   * dispose, entity destroy): the first error is rethrown at the end, the later ones are logged.
   *
   * @param entityId - The {@link EntityId} returned by `spawn`.
   */
  despawn(entityId: EntityId): void;

  /**
   * Optional array of actor plugins that this actor's factory depends on via
   * `useActor()`. Populated at build time by the `@gwenjs/vite` transform so
   * that `useActor()` in a scene factory can transitively register all required
   * plugins before the scene bootstraps.
   *
   * Not set in test environments (no Vite transform). Do not rely on this field
   * being present at runtime — always check for `undefined` before iterating.
   *
   * @internal Set by the Vite actor transform; do not mutate manually.
   */
  _deps?: GwenPlugin[];
}

/**
 * Definition of an actor produced by `defineActor()`.
 */
export interface ActorDefinition<Props, PublicAPI> {
  /** ECS plugin of the actor — pass to `engine.use()`. Same object as `_plugin`. */
  readonly plugin: GwenPlugin;
  /** Internal ECS plugin, with `spawn` and `despawn`. Same object as `plugin`. @internal */
  readonly _plugin: ActorPlugin<Props>;
  /** Live instance registry (entityId → instance). @internal */
  readonly _instances: Map<EntityId, ActorInstance<PublicAPI>>;
  /** Prefab declaring memory layout. @internal */
  readonly _prefab: PrefabDefinition<readonly ComponentDef[]>;
  /** Debug name (injected by Vite transform, else 'anonymous'). @internal */
  readonly __actorName__: string;
  /** Dev only: the file that defines the actor, when the build tells it. @internal */
  readonly __actorFile__?: string;
  /** Dev only: true once `__actorFile__` no longer defines the name. @internal */
  readonly __actorGone__?: () => boolean;
  /** @internal Type-only marker. Not present at runtime. */
  readonly __props__?: Props;
  /** @internal Type-only marker. Not present at runtime. */
  readonly __api__?: PublicAPI;
}

// ─── Layout types ─────────────────────────────────────────────────────────────

/**
 * A handle to a single entity spawned by `placeActor`, `placeGroup`, or `placePrefab`.
 *
 * @template API - The public API object returned by the actor factory. `void` for groups/prefabs.
 */
export interface PlaceHandle<API> {
  /** ECS entity ID assigned at spawn time. */
  readonly entityId: EntityId;
  /**
   * Public API returned by the actor factory.
   * `void` for groups and prefabs.
   * @throws {GwenActorError} `CORE:ACTOR_SPAWN_PENDING` when read inside an open chunk loop
   *   before the actor factory ran. Read it after the loop.
   */
  readonly api: API;
  /**
   * Update the entity's local position (triggers TransformDirty → Rust propagation).
   * An entity with no 2D node, such as a `set.at3d` actor, moves its 3D node: `z` is 0 when left
   * out, and rotation, scale and parent stay.
   * @param pos - `[x, y]` or `[x, y, z]` local coordinates.
   */
  moveTo(pos: [number, number] | [number, number, number]): void;
  /** Despawn this entity without affecting other entities in the layout. */
  despawn(): void;
}

/**
 * Opaque definition produced by `defineLayout()`. Pass to `useLayout()`.
 *
 * @template Refs - The object type returned by the layout factory.
 */
export interface LayoutDefinition<Refs extends Record<string, PlaceHandle<unknown>>> {
  /** @internal */
  _factory: () => Refs;
  /** @internal Display name used by devtools and HMR. */
  __layoutName__: string;
}

/**
 * Options for `useLayout()`.
 */
export interface UseLayoutOptions {
  /**
   * When `true`, entities are not spawned until `load()` is explicitly called.
   * @default false
   */
  lazy?: boolean;
  /**
   * Maximum number of entities to spawn per frame when loading.
   * Prevents frame drops for layouts with >100 entities.
   *
   * Must be a positive integer; `useLayout()` throws `CORE:INVALID_CHUNK_SIZE`
   * otherwise. When set, the layout factory runs once and its `placeActor`,
   * `placePrefab` and `placeGroup` calls only record their spawn. `load()` then spawns
   * at most `chunkSize` of them per frame, in call order, on `engine:before-update`,
   * and resolves when the last one is alive. `refs` stays `{}` until then.
   *
   * Inside the factory, a returned handle is not spawned yet: reading its `entityId`,
   * `api`, `moveTo` or `despawn` throws `CORE:LAYOUT_HANDLE_NOT_SPAWNED`. Passing
   * a handle as `parent` works when it was placed earlier (it is spawned first).
   *
   * Without this option, `load()` spawns everything in one pass.
   */
  chunkSize?: number;
}

/**
 * Live handle returned by `useLayout()`.
 *
 * @template Refs - The typed refs returned by the layout factory.
 */
export interface LayoutHandle<Refs> {
  /**
   * The handles returned by the layout factory, typed automatically.
   * `{}` until `load()` resolves (with `chunkSize`, until the last chunk has spawned),
   * and again after `dispose()`.
   */
  readonly refs: Refs;
  /** `true` if the layout is currently loaded (entities are alive). */
  readonly active: boolean;
  /**
   * Spawn all entities declared in the layout factory.
   * Resolves when all entities are alive: at once, or after `ceil(m / chunkSize)` frames
   * with `chunkSize`. A second call while loading returns the same promise.
   * If `dispose()` or `engine.stop()` runs during a progressive load, the promise
   * resolves and `active` stays `false`, whoever called `dispose()` (another frame hook, or
   * a spawn in progress), and everything spawned, including the entity being built, is
   * destroyed: a placed actor is despawned, so its `onDestroy` and `onCleanup` run. If the
   * factory or a `place*` call throws (with or without `chunkSize`), the promise rejects with
   * that error and every entity the layout created, including a half-built one, is destroyed
   * (placed actors are despawned the same way); a failure while destroying does not replace
   * the original error. `active` stays `false`, `refs` stays `{}` and a later `load()` runs the
   * factory again. With `lazy: false` nobody awaits `load()`, so a failure is emitted on the
   * engine error bus (`engine.errors`) with code `CORE:LAYOUT_LOAD_FAILED` and the original error
   * in `error`. `engine.stop()` never rejects because of a layout: a cleanup failure there, or in
   * a frame hook, is emitted with code `CORE:LAYOUT_DISPOSE_FAILED`.
   *
   * @throws {GwenActorError} Rejects with CORE:ACTOR_SPAWN_AFTER_SCOPE_END (`reason` "disposed" or "asleep") when the scope that made the handle was disposed or sleeps. Nothing is created and `active` stays `false`.
   */
  load(): Promise<void>;
  /**
   * Despawn the actors this layout placed (their `onDestroy` and `onCleanup` run), then destroy
   * its other entities in a single `bulk_destroy` WASM call. A cleanup that throws does not stop
   * the others: once every entity is handled, the promise rejects with the first error.
   * Idempotent — safe to call on an inactive layout.
   */
  dispose(): Promise<void>;
}
