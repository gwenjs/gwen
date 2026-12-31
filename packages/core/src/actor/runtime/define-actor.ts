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

import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import { useEngine } from "../../engine/engine-local.js";
import { createDisposable } from "../../disposable.js";
import type { GwenEngineBase } from "@gwenjs/schema";
import type { EntityId } from "../../engine/engine-api";
import type { ComponentDef } from "../../system/runtime/define-system";
import type { ActorDefinition, ActorInstance, ActorPlugin, BareOnly, BarePrefab } from "./types";
import type { ActorArgs, ActorCall, FactoryProps, OneArg } from "./types";
import { _actorCtx } from "./actor-context";
import { DefinitionInstances } from "./definition-instances";
import { ACTOR_WITHOUT_PREFAB, withMarkerPrefab } from "./actor-marker";
import { incompleteActorDefinition } from "./incomplete-definition";
import { createActorTeardown } from "./actor-teardown";
import { createActorSpawn, type SpawnCore } from "./actor-spawn";
import { sealActor } from "./actor-name.js";
import { installHotActor } from "./actor-hot";
import type { PrefabDefinition } from "./define-prefab";

import type { ScopeEngine } from "../../context/scope";

export { actorIdentityFor, actorTablesFor, tryUseEntityId, useEntityId } from "./actor-context";
export { _getActorEntityId } from "./actor-context";
export type { ActorTables } from "./actor-context";
export { DefinitionInstances } from "./definition-instances";
export { onDestroy, onDisable, onEnable, onReset, onRelease, onStart } from "./lifecycle";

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
  engine: ScopeEngine;
}

/**
 * Returns the full actor context (entityId + instance + engine) for the currently
 * spawning actor, or `null` if no factory is running.
 *
 * @internal Used by composables that need access to the full actor context.
 */
export function _getActorContext(): ActorContext | null {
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
export function _getActorEngine(composable: string): ScopeEngine {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, composable);
  }
  return ctx.engine;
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

/**
 * Defines an actor type: a composable, instance-based game object backed by a
 * single ECS entity per instance.
 *
 * @overload
 * Explicit name form — use without the Vite plugin (tests, Node.js scripts).
 * @param name    - Unique plugin name. Must be distinct across all `defineActor()` calls
 *                  registered with the same engine.
 * @param prefab  - Optional: without one the entity holds a hidden component (`actor-marker.ts`).
 * @param factory - Per-instance setup function. May register lifecycle callbacks
 *                  and return a public API object. Its props are those of the prefab, or
 *                  more: a factory that asks for extra props (a callback, say) types `spawn`.
 * @param options - Optional configuration. Pass `{ deps: [...] }` to declare
 *                  child actor dependencies explicitly.
 * @throws {GwenError} code `CORE:DEFINITION_INCOMPLETE` when the arguments hold no factory
 *                  function, when the argument before it is not a prefab, or when a function
 *                  follows it.
 */
export function defineActor<
  PublicAPI,
  _G extends OneArg = OneArg,
  F extends () => unknown = () => PublicAPI,
>(
  ...args: ActorArgs<F & (() => PublicAPI) & BareOnly<_G>, FactoryProps<F>, PublicAPI>
): ActorDefinition<FactoryProps<F>, PublicAPI>;
export function defineActor<Props, PublicAPI>(
  ...args: ActorArgs<(props: Props) => PublicAPI, Props, PublicAPI>
): ActorDefinition<Props, PublicAPI>;
export function defineActor<E extends readonly ComponentDef[], P, P2 extends P, PublicAPI>(
  prefab: PrefabDefinition<E, P>,
  factory: [P] extends [void] ? never : (props: P2) => PublicAPI,
  options?: DefineActorOptions<P2, PublicAPI>,
): ActorDefinition<P2, PublicAPI>;
export function defineActor<E extends readonly ComponentDef[], P, P2 extends P, PublicAPI>(
  name: string,
  prefab: PrefabDefinition<E, P>,
  factory: [P] extends [void] ? never : (props: P2) => PublicAPI,
  options?: DefineActorOptions<P2, PublicAPI>,
): ActorDefinition<P2, PublicAPI>;
// `F` has a default, so `<PublicAPI>` alone resolves here. A second type argument, `never` and `any`
// included, turns `BarePrefab<_G>` into `never`: `<Props, PublicAPI>` calls skip this overload.
export function defineActor<
  PublicAPI,
  _G extends OneArg = OneArg,
  F extends () => unknown = () => PublicAPI,
>(
  prefab: BarePrefab<_G>,
  factory: F & (() => PublicAPI),
  options?: DefineActorOptions<FactoryProps<F>, PublicAPI>,
): ActorDefinition<FactoryProps<F>, PublicAPI>;
export function defineActor<Props, PublicAPI>(
  prefab: PrefabDefinition<readonly ComponentDef[]>,
  factory: (props: Props) => PublicAPI,
  options?: DefineActorOptions<Props, PublicAPI>,
): ActorDefinition<Props, PublicAPI>;
// Repeated: TypeScript reports a refused call against the last overload of its argument count.
export function defineActor<E extends readonly ComponentDef[], P, P2 extends P, PublicAPI>(
  prefab: PrefabDefinition<E, P>,
  factory: [P] extends [void] ? never : (props: P2) => PublicAPI,
  options?: DefineActorOptions<P2, PublicAPI>,
): ActorDefinition<P2, PublicAPI>;
// `F` has a default, so `<PublicAPI>` alone resolves here. A second type argument, `never` and `any`
// included, turns `BarePrefab<_G>` into `never`: `<Props, PublicAPI>` calls skip this overload.
export function defineActor<
  PublicAPI,
  _G extends OneArg = OneArg,
  F extends () => unknown = () => PublicAPI,
>(
  name: string,
  prefab: BarePrefab<_G>,
  factory: F & (() => PublicAPI),
  options?: DefineActorOptions<FactoryProps<F>, PublicAPI>,
): ActorDefinition<FactoryProps<F>, PublicAPI>;
export function defineActor<Props, PublicAPI>(
  name: string,
  prefab: PrefabDefinition<readonly ComponentDef[]>,
  factory: (props: Props) => PublicAPI,
  options?: DefineActorOptions<Props, PublicAPI>,
): ActorDefinition<Props, PublicAPI>;
/* @__NO_SIDE_EFFECTS__ */
export function defineActor<Props, PublicAPI>(
  first: ActorCall<Props, PublicAPI>[0],
  second?: ActorCall<Props, PublicAPI>[1],
  third?: ActorCall<Props, PublicAPI>[2],
  fourth?: ActorCall<Props, PublicAPI>[3],
): ActorDefinition<Props, PublicAPI> {
  // Named parameters, not a rest tuple: the minifier then drops the parse a game does not use.
  if (ACTOR_WITHOUT_PREFAB)
    [first, second, third, fourth] = withMarkerPrefab([first, second, third, fourth]);
  const name = typeof first === "string" ? first : undefined;
  const prefab = typeof first === "string" ? second : first;
  const factory = name === undefined ? second : third;
  const options = name === undefined ? third : fourth;
  if (
    !(prefab instanceof Object) ||
    !("components" in prefab) ||
    typeof factory !== "function" ||
    typeof options === "function"
  )
    throw incompleteActorDefinition(name);
  const pluginName = name ?? `actor-${++_actorPluginCounter}`;
  const _buckets = new WeakMap<ScopeEngine, Map<EntityId, ActorInstance<PublicAPI>>>();
  const _engines = new Set<ScopeEngine>();
  const _instances = new DefinitionInstances<PublicAPI>(_buckets, _engines);

  const core: SpawnCore<Props, PublicAPI> = {
    prefab,
    factory,
    _log: null,
    get _plugin(): ActorPlugin<Props> {
      return _plugin;
    },
  };
  const [abortSpawn, despawnChildren, despawn] = createActorTeardown(
    core,
    pluginName,
    _buckets,
    _engines,
  );
  const [spawn, spawnAt] = createActorSpawn(core, abortSpawn, pluginName, _buckets, _engines);

  // ─── Plugin ───────────────────────────────────────────────────────────────

  const _plugin: ActorPlugin<Props> = {
    name: pluginName,

    setup(engine: GwenEngineBase): void {
      const real = useEngine();
      core._log = engine.logger.child(`actor:${pluginName}`);
      if (_engines.has(real)) return;
      _engines.add(real);
      real.disposables.add(
        "actor-engine",
        createDisposable(() => {
          _engines.delete(real);
          _buckets.delete(real);
        }),
      );
    },

    spawn,
    despawn,
  };

  // The Vite transform writes what the factory needs into `options.deps`. It assigns `_deps`
  // after the declaration only for a dependency declared later in that declaration.
  if (options?.deps !== undefined) _plugin._deps = options.deps.map((d) => d._plugin);

  const definition: ActorDefinition<Props, PublicAPI> = {
    plugin: _plugin,
    _plugin,
    _instances,
    _prefab: core.prefab,
    __actorName__: pluginName,
  };
  // `ActorHandle.spawn`, `placeActor` and `useChildren().add` place before the factory through this.
  sealActor(definition, spawnAt, () => core.prefab.init !== undefined || core.factory.length > 0);

  // Dev only: what a hot swap needs. A production build builds none of it.
  if (__GWEN_DEV__)
    installHotActor(core, definition, despawnChildren, pluginName, _buckets, _engines);

  return definition;
}
