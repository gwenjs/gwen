import { createEntityId, GwenError } from "@gwenjs/schema";
import type { GwenZoneFocus, GwenZoneStatus, GwenZoneStreamer } from "@gwenjs/schema";
import { GwenScope } from "../../context/scope.js";
import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import { actorTablesFor } from "../../actor/runtime/actor-context.js";
import { layoutAmbient } from "../../actor/runtime/layout-ambient.js";
import { SCENE_REGISTRAR_KEY } from "../../actor/runtime/scene-registrar-key.js";
import type { GwenPlugin } from "../../engine/engine-types.js";
import { entityIndex } from "../../types/entity.js";
import type { EntityId } from "../../types/entity.js";
import { unwrapEngine, useEngine } from "../../engine/engine-local.js";
import { inBuild } from "../../engine/builds.js";
import { HOT_ACTOR_OWNER } from "../../actor/runtime/dev-seam.js";
import { ActorErrorCodes } from "../../errors.generated.js";
import { onEnter, onExit } from "../runtime/scene-context.js";
import type { ZoneContext, ZoneDefinition } from "./define-zone.js";
import { ZoneErrorCodes } from "./zone-codes.js";
import { keptStates } from "./zone-persist.js";
import { ZONE_HOT_SOURCE, isReplaced, latestZone, liveStreamers, swapped } from "./zone-hot.js";
import type { HotStreamer } from "./zone-hot.js";
import type { KeptState } from "./zone-persist.js";

export interface UseZonesOptions {
  readonly focus: () => GwenZoneFocus;
  /** A zone loads when the focus is at most this far from its area. */
  readonly loadDistance: number;
  /** A zone unloads when the focus is farther. Default: `loadDistance * 1.5`. */
  readonly unloadDistance?: number;
  /** Zones that may be `loading` or `spawning` at once. Default 1. */
  readonly maxLoading?: number;
  /** Entities each layout of a zone setup spawns per frame. A positive integer. Default 32. */
  readonly chunkSize?: number;
  /**
   * Keep the zone states on the engine, by `<scene>/<zone>`, so they survive a scene that is left
   * and entered again. Default false: a state dies with the scene instance.
   */
  readonly persist?: boolean;
}

export type UseZonesStreamer = GwenZoneStreamer;

/** A `pin()` that waits for its zone to be `active`. */
interface Waiter {
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

/** One load of a zone. It is the `signal` of `load`; `ready` turns true when `load` is done. */
interface Attempt {
  aborted: boolean;
  ready: boolean;
}

interface Zone {
  definition: ZoneDefinition<unknown>; // a dev hot swap replaces it
  readonly name: string;
  /** Where the state is kept when `persist` is on: `<scene>/<zone>`. */
  readonly key: string;
  status: GwenZoneStatus;
  scope: GwenScope | null;
  /** The load in progress. Dropped when the zone unloads: a late promise then changes nothing. */
  attempt: Attempt | null;
  /** The state of the zone, boxed so an `undefined` state is told from none. Lives with the streamer. */
  held: KeptState | null;
  /** The `onUnload` callbacks of the current load, in registration order. */
  unloads: (() => void)[];
  /** Kept loaded whatever the distance, until `unpin` or the scene leaves. */
  pinned: boolean;
  /** The `pin()` calls that wait for `active`. */
  waiters: Waiter[];
  /** Entities created while the setup ran, destroyed with the zone, each with its pool life then. */
  made: (readonly [id: EntityId, life: number])[];
}

/** Squared distance from `focus` to the zone: its own `distance` when it has one (below 0 counts as 0; NaN is far). */
function distanceSquared({ definition }: Zone, focus: GwenZoneFocus): number {
  const { x, y, width, height } = definition.options.area;
  const custom = definition.options.distance;
  if (custom !== undefined) {
    const distance = custom(focus);
    return distance < 0 ? 0 : distance * distance;
  }
  const dx = focus.x < x ? x - focus.x : focus.x > x + width ? focus.x - x - width : 0;
  const dy = focus.y < y ? y - focus.y : focus.y > y + height ? focus.y - y - height : 0;
  return dx * dx + dy * dy;
}

const zoneError = (code: string, message: string): GwenError =>
  new GwenError(code, message, { composable: "useZones" });

/**
 * Stream `zones` around a focus point, from a `defineScene()` factory, once the scene is entered.
 * One zone starts to load per frame, at most `maxLoading` at a time. `load` runs off the frame; then
 * `setup` runs on a frame, and its layouts spawn `chunkSize` entities per frame. A zone whose load
 * or setup fails is `failed` until the focus leaves `unloadDistance`. A zone keeps its `state`
 * between unloads unless `keepState` is false; the state dies with the scene instance. `onUnload`
 * callbacks run in order on the full zone, before its entities go; one that throws is reported as
 * `CORE:ZONE_UNLOAD_FAILED` and the next still runs. `pin()` keeps a zone loaded whatever the
 * distance and resolves when it is `active`; `settled()` resolves when no zone is loading.
 * What a setup makes dies with the zone: the entities it creates, and the actors it uses, which
 * are installed on the engine when the setup runs. An unload gives a pooled actor back to its pool
 * only while the zone still holds it: one released during the life of the zone is no longer the
 * zone's, and an actor acquired later on the same slot stays.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_SCENE_CONTEXT` outside a scene factory.
 * @throws {GwenError} `CORE:ZONE_OPTIONS` for a bad option or a zone listed twice, and
 * `CORE:ZONE_UNKNOWN` from `status()`, `stateOf()`, `pin()` and `unpin()` for a name that is not
 * in the list. A `pin()` rejects with `CORE:ZONE_UNLOADED` when its zone unloads before it is
 * `active`, and with the load error when the zone fails.
 */
export function useZones(
  zones: readonly ZoneDefinition<unknown>[],
  options: UseZonesOptions,
): UseZonesStreamer {
  const sceneScope = GwenScope.current();
  if (sceneScope === null || sceneScope.meta.type !== "scene") {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "useZones");
  }
  const owner: GwenScope = sceneScope; // narrowed once: the functions below do not lose it
  const engine = useEngine("useZones");
  const loadDistance = options.loadDistance;
  const unloadDistance = options.unloadDistance ?? loadDistance * 1.5;
  const maxLoading = options.maxLoading ?? 1;
  if (!(loadDistance >= 0) || !(unloadDistance >= loadDistance) || !(maxLoading >= 1)) {
    throw zoneError(
      ZoneErrorCodes.OPTIONS,
      `useZones needs loadDistance >= 0, unloadDistance >= loadDistance and maxLoading >= 1. Received ${[loadDistance, unloadDistance, maxLoading].join(", ")}.`,
    );
  }
  const chunkSize = options.chunkSize ?? 32;
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw zoneError(
      ZoneErrorCodes.OPTIONS,
      `useZones chunkSize must be a positive integer, received ${String(chunkSize)}.`,
    );
  }
  const loadSquared = loadDistance * loadDistance;
  const unloadSquared = unloadDistance * unloadDistance;
  const kept = options.persist === true ? keptStates(engine) : null;
  const list: Zone[] = [];
  const byName = new Map<string, Zone>();
  for (const definition of zones) {
    const name = definition.zoneName;
    if (byName.has(name)) {
      throw zoneError(ZoneErrorCodes.OPTIONS, `Zone "${name}" is listed twice in useZones.`);
    }
    const key = `${sceneScope.sceneName ?? ""}/${name}`;
    const zone: Zone = {
      // Dev only: a scene no save ran again lists an old version.
      definition: __GWEN_DEV__ ? latestZone(definition) : definition,
      name,
      key,
      status: "unloaded",
      scope: null,
      attempt: null,
      held: kept?.get(key) ?? null,
      unloads: [],
      pinned: false,
      waiters: [],
      made: [],
    };
    list.push(zone);
    byName.set(name, zone);
  }
  const installed = new Set<GwenPlugin>(); // the actor plugins a zone setup put on the engine
  const idle: (() => void)[] = []; // the `settled()` calls that wait
  let loaded: readonly string[] = []; // new array only on a change
  const counts = (status: GwenZoneStatus): boolean => status === "active" || status === "spawning";
  const reason = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
  const report = (zone: Zone, code: string, error: unknown): void => {
    let source = `zone:${zone.name}`;
    if (__GWEN_DEV__) {
      if (swapped.has(zone)) source = ZONE_HOT_SOURCE;
    }
    engine.errors.emit({
      level: "error",
      code,
      message: `[GWEN] zone "${zone.name}": ${reason(error)}`,
      source,
      error,
    });
  };
  function busy(): number {
    let count = 0;
    for (const zone of list)
      if (zone.status === "loading" || zone.status === "spawning") count += 1;
    return count;
  }
  function setStatus(zone: Zone, status: GwenZoneStatus): void {
    const previous = zone.status;
    if (previous === status) return;
    zone.status = status;
    if (__GWEN_DEV__) {
      if (status === "active" || status === "unloaded") swapped.delete(zone);
    }
    if (counts(previous) !== counts(status)) {
      loaded = list.filter((entry) => counts(entry.status)).map((entry) => entry.name);
    }
    if (idle.length > 0 && busy() === 0) for (const resolve of idle.splice(0)) resolve();
    const event = { scene: sceneScope?.sceneName ?? null, zone: zone.name, status, previous };
    void Promise.resolve(engine.hooks.callHook("zone:status", event)).catch((error: unknown) =>
      report(zone, ZoneErrorCodes.HOOK_FAILED, error),
    );
  }
  /** Which pool life the slot of `id` is in. It stays 0 for an entity no pool holds. */
  const poolLife = (id: EntityId): number =>
    actorTablesFor(engine).poolLives?.[entityIndex(id)] ?? 0;
  const settle = (zone: Zone, error: unknown): void => {
    for (const waiter of zone.waiters.splice(0)) waiter.reject(error);
  };
  /** Abort the load of `zone`, run its `onUnload` callbacks, then release everything it holds. */
  function release(zone: Zone): void {
    if (zone.attempt !== null) zone.attempt.aborted = true;
    zone.attempt = null;
    for (const unload of zone.unloads.splice(0)) {
      try {
        unload();
      } catch (error) {
        report(zone, ZoneErrorCodes.UNLOAD_FAILED, error);
      }
    }
    zone.scope?.dispose(); // everything a zone holds hangs on its scope
    zone.scope = null;
    // A pooled actor goes back to its pool, so a reload reuses it and `stats()` stays true.
    const pooled = actorTablesFor(engine).poolRelease;
    for (const [id, life] of zone.made.splice(0)) {
      // An actor its pool took back since then is not the zone's: the slot may serve someone else.
      if (!engine.isAlive(id) || poolLife(id) !== life) continue;
      const giveBack = pooled.get(id);
      try {
        if (giveBack === undefined) engine.destroyEntity(id);
        else giveBack(id);
      } catch (error) {
        report(zone, ZoneErrorCodes.UNLOAD_FAILED, error);
      }
    }
    settle(zone, zoneError(ZoneErrorCodes.UNLOADED, `Zone "${zone.name}" was unloaded.`));
    if (zone.definition.options.keepState === false) {
      zone.held = null;
      kept?.delete(zone.key);
    }
  }
  /** Fail `zone` unless `attempt` is not its current load any more. */
  function fail(zone: Zone, attempt: Attempt, error: unknown): void {
    if (zone.attempt !== attempt) return;
    settle(zone, error);
    release(zone);
    setStatus(zone, "failed");
    report(zone, ZoneErrorCodes.LOAD_FAILED, error);
  }
  function startLoad(zone: Zone): void {
    const attempt: Attempt = { aborted: false, ready: false };
    zone.attempt = attempt;
    setStatus(zone, "loading");
    const { options: zoneOptions } = zone.definition;
    if (zoneOptions.load === undefined) {
      attempt.ready = true;
      build(zone, attempt); // nothing to wait for: the setup runs on the tick that picked the zone
      return;
    }
    let loading: Promise<void>;
    try {
      loading = Promise.resolve(zoneOptions.load(attempt));
    } catch (error) {
      fail(zone, attempt, error);
      return;
    }
    loading.then(
      () => void (attempt.ready = true),
      (error: unknown) => fail(zone, attempt, error),
    );
  }
  /** Run the setup of a zone whose load is done. Its layouts then spawn `chunkSize` a frame. */
  function build(zone: Zone, attempt: Attempt): void {
    const name = `zone:${zone.name}`;
    const scope = owner.run(() => new GwenScope(engine, { type: "zone", name }, owner));
    zone.scope = scope;
    const layouts: Promise<void>[] = [];
    const previous = layoutAmbient.current;
    const outer = engine.tryInject(SCENE_REGISTRAR_KEY);
    // The scene registrar only collects plugins for a scene that is being built: this one installs.
    engine.provide(SCENE_REGISTRAR_KEY, {
      register(plugin: GwenPlugin): void {
        // Dev asks for an actor at each build: who holds its name is recorded there.
        const claims = __GWEN_DEV__ ? HOT_ACTOR_OWNER in plugin : false;
        if (!claims && installed.has(plugin)) return;
        installed.add(plugin);
        const use = (): Promise<void> => engine.use(plugin);
        const used = __GWEN_DEV__
          ? inBuild(
              [`scene:${sceneScope?.sceneName}`, name],
              use,
              undefined,
              isReplaced(zone.definition),
            )
          : use();
        used.catch((error: unknown) => {
          installed.delete(plugin);
          fail(zone, attempt, error);
        });
      },
    });
    const make = (id: EntityId): void => void zone.made.push([id, poolLife(id)]);
    const stopMaking = engine.hooks.hook("entity:spawn", make);
    // A pool reuse spawns nothing: the actor it wakes is the zone's too. The hook gives the raw id.
    const stopWaking = engine.hooks.hook("actor:enable", (raw) => {
      make(createEntityId(Number(raw & 0xffffffffn), Number(raw >> 32n)));
    });
    layoutAmbient.current = {
      chunkSize,
      track: (loading) => void layouts.push(loading),
      held: () => engine.time.simulationPaused, // a hold defers the chunk steps
    };
    try {
      const held = (zone.held ??= { value: zone.definition.options.state?.() });
      kept?.set(zone.key, held);
      const context: ZoneContext<unknown> = {
        name: zone.name,
        state: held.value,
        onUpdate: (fn) => void scope.hook("engine:update", fn),
        onUnload: (fn) => void zone.unloads.push(fn),
      };
      engine.run(() => scope.run(() => zone.definition.options.setup(context)));
    } catch (error) {
      const tell = (): void => fail(zone, attempt, error);
      // The spawn of a refused actor throws before its `use` rejects with the reason.
      const early = error instanceof GwenError && error.code === ActorErrorCodes.PLUGIN_NOT_READY;
      if (!early) tell();
      else {
        scope.pause(); // no update of the failed setup, not even in this frame
        // A refused `use` has rejected already: it fails the zone first. No install is waited for.
        queueMicrotask(tell);
      }
      return;
    } finally {
      stopMaking();
      stopWaking();
      if (outer !== undefined) engine.provide(SCENE_REGISTRAR_KEY, outer);
      layoutAmbient.current = previous;
    }
    setStatus(zone, "spawning");
    Promise.all(layouts).then(
      () => {
        if (zone.attempt !== attempt) return;
        setStatus(zone, "active");
        for (const waiter of zone.waiters.splice(0)) waiter.resolve();
      },
      (error: unknown) => fail(zone, attempt, error),
    );
  }
  // Streaming starts when the scene is entered, not while it is being built or preloaded.
  let entered = false;
  onEnter(() => void (entered = true));
  sceneScope.hook("engine:before-update", () => {
    if (!entered || engine.time.simulationPaused) return; // a hold defers load start, setup and teardown
    const focus = options.focus();
    let nearest: Zone | null = null;
    let nearestDistance = Infinity;
    let built: Zone | null = null;
    for (const zone of list) {
      const distance = distanceSquared(zone, focus);
      if (zone.status !== "unloaded") {
        if (!zone.pinned && !(distance <= unloadSquared)) {
          release(zone);
          setStatus(zone, "unloaded");
        } else if (built === null && zone.status === "loading" && zone.attempt?.ready === true) {
          built = zone; // one setup per frame
        }
      } else if (zone.pinned || distance <= loadSquared) {
        const rank = zone.pinned ? -1 : distance; // a pinned zone goes first
        if (rank < nearestDistance) {
          nearest = zone;
          nearestDistance = rank;
        }
      }
    }
    if (built?.attempt) build(built, built.attempt);
    if (nearest !== null && busy() < maxLoading) startLoad(nearest);
  });
  const unloadAll = (): void => {
    for (const zone of list) {
      zone.pinned = false;
      release(zone);
      setStatus(zone, "unloaded");
    }
  };
  // The scene scope disposes its children before its cleanups: `onExit` is the last moment the
  // zones are full. A scene put to sleep (`kept`) keeps its zones. The cleanup is the fallback.
  onExit((info) => void (info.kept || unloadAll()));
  sceneScope.onCleanup(unloadAll);
  if (__GWEN_DEV__) {
    const hot: HotStreamer = {
      engine: unwrapEngine(engine),
      swap(next, linked) {
        // By link: another file's zone of the same name keeps its code.
        const zone = linked
          ? list.find((entry) => latestZone(entry.definition) === next)
          : byName.get(next.zoneName);
        if (zone === undefined) return false;
        const wasLoaded = zone.status !== "unloaded" && zone.status !== "failed";
        const { held } = zone;
        const waiters = zone.waiters.splice(0); // a `pin()` that waits for the zone waits for the new one
        release(zone);
        setStatus(zone, "unloaded");
        zone.waiters.push(...waiters);
        zone.definition = next;
        zone.held = held; // a hot swap keeps the state, `keepState: false` too
        if (held !== null) kept?.set(zone.key, held);
        swapped.add(zone);
        return wasLoaded;
      },
    };
    liveStreamers.add(hot);
    sceneScope.onCleanup(() => void liveStreamers.delete(hot));
  }
  function named(name: string): Zone {
    const zone = byName.get(name);
    if (zone === undefined) {
      throw zoneError(
        ZoneErrorCodes.UNKNOWN,
        `Zone "${name}" is not in this useZones list. Known zones: ${[...byName.keys()].join(", ") || "none"}.`,
      );
    }
    return zone;
  }
  return {
    get loaded() {
      return loaded;
    },
    status: (name: string): GwenZoneStatus => named(name).status,
    stateOf: (name: string): unknown => named(name).held?.value,
    pin(name: string): Promise<void> {
      const zone = named(name);
      zone.pinned = true;
      if (zone.status === "active") return Promise.resolve();
      if (zone.status === "failed") setStatus(zone, "unloaded"); // a pin retries a failed zone
      return new Promise<void>((resolve, reject) => void zone.waiters.push({ resolve, reject }));
    },
    unpin(name: string): void {
      named(name).pinned = false;
    },
    settled: (): Promise<void> =>
      busy() === 0 ? Promise.resolve() : new Promise<void>((resolve) => void idle.push(resolve)),
  };
}
