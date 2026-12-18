/**
 * `useZones()`: stream the zones of a scene around a focus point.
 *
 * Ownership. The streamer lives in the scene scope. Each loaded zone has one scope, a child of the
 * scene scope: the scene runtime stays the only life cycle owner. A scene that is covered or asleep
 * stops the streamer and every zone with it, and a scene that is released releases every zone first.
 * Unloading a zone is `scope.dispose()`. Nothing else holds a zone resource.
 *
 * Frame cost. One squared distance per zone per frame, no square root, no allocation on a frame
 * where no zone changes. One zone loads per frame, the nearest one.
 */
import { GwenError } from "@gwenjs/schema";
import type { GwenZoneFocus, GwenZoneStatus, GwenZoneStreamer } from "@gwenjs/schema";
import { GwenScope } from "../../context/scope.js";
import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import { useEngine } from "../../engine/engine-local.js";
import { onEnter, onExit } from "../runtime/scene-context.js";
import type { ZoneContext, ZoneDefinition } from "./define-zone.js";
import { ZoneErrorCodes } from "./zone-codes.js";

/** What `useZones()` reads. */
export interface UseZonesOptions {
  /** The point to stream around: the player, the camera. Called once per frame. */
  readonly focus: () => GwenZoneFocus;
  /** A zone loads when the focus is at most this far from its area. */
  readonly loadDistance: number;
  /** A zone unloads when the focus is farther than this. Default: `loadDistance * 1.5`. */
  readonly unloadDistance?: number;
  /** Zones that may load at the same time. Default 1. */
  readonly maxLoading?: number;
}

/** What `useZones()` returns: the zones that are loaded, and the status of one zone. */
export type UseZonesStreamer = Pick<GwenZoneStreamer, "loaded" | "status">;

interface Zone {
  readonly definition: ZoneDefinition<unknown>;
  readonly name: string;
  /** The box of the zone, low and high corners. */
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  status: GwenZoneStatus;
  scope: GwenScope | null;
}

/** Squared distance from a point to the box of a zone. 0 inside. */
function distanceSquared(zone: Zone, focus: GwenZoneFocus): number {
  const x = focus.x;
  const y = focus.y;
  const dx = x < zone.x0 ? zone.x0 - x : x > zone.x1 ? x - zone.x1 : 0;
  const dy = y < zone.y0 ? zone.y0 - y : y > zone.y1 ? y - zone.y1 : 0;
  return dx * dx + dy * dy;
}

function zoneError(code: string, message: string): GwenError {
  return new GwenError(code, message, { composable: "useZones" });
}

/**
 * Stream `zones` around a focus point. Call it in a `defineScene()` factory. Streaming starts when
 * the scene is entered (after its `onEnter` callbacks of the factory that came first), not while
 * the factory runs.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_SCENE_CONTEXT` outside a scene factory.
 * @throws {GwenError} `CORE:ZONE_OPTIONS` when a distance or `maxLoading` is out of range, or a
 * zone is listed twice. `status()` throws `CORE:ZONE_UNKNOWN` for a name that is not in the list.
 *
 * @example
 * ```ts
 * export const World = defineScene("World", () => {
 *   const player = useActor(Player);
 *   useZones([Forest, Village], { focus: () => player.position(), loadDistance: 600 });
 * });
 * ```
 */
export function useZones(
  zones: readonly ZoneDefinition<unknown>[],
  options: UseZonesOptions,
): UseZonesStreamer {
  const sceneScope = GwenScope.current();
  if (sceneScope === null || sceneScope.meta.type !== "scene") {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "useZones");
  }
  const engine = useEngine("useZones");
  const loadDistance = options.loadDistance;
  const unloadDistance = options.unloadDistance ?? loadDistance * 1.5;
  const maxLoading = options.maxLoading ?? 1;
  if (!(loadDistance >= 0) || !(unloadDistance >= loadDistance) || !(maxLoading >= 1)) {
    throw zoneError(
      ZoneErrorCodes.OPTIONS,
      `useZones needs loadDistance >= 0, unloadDistance >= loadDistance and maxLoading >= 1. Received ${String(loadDistance)}, ${String(unloadDistance)}, ${String(maxLoading)}.`,
    );
  }
  const loadSquared = loadDistance * loadDistance;
  const unloadSquared = unloadDistance * unloadDistance;

  const list: Zone[] = [];
  const byName = new Map<string, Zone>();
  for (const definition of zones) {
    const name = definition.zoneName;
    if (byName.has(name)) {
      throw zoneError(ZoneErrorCodes.OPTIONS, `Zone "${name}" is listed twice in useZones.`);
    }
    const area = definition.options.area;
    const zone: Zone = {
      definition,
      name,
      x0: area.x,
      y0: area.y,
      x1: area.x + area.width,
      y1: area.y + area.height,
      status: "unloaded",
      scope: null,
    };
    list.push(zone);
    byName.set(name, zone);
  }

  /** The names of the active zones. A new array only when a zone becomes or stops being active. */
  let loaded: readonly string[] = [];
  let closed = false;

  function setStatus(zone: Zone, status: GwenZoneStatus): void {
    const previous = zone.status;
    if (previous === status) return;
    zone.status = status;
    if (previous === "active" || status === "active") {
      loaded = list.filter((entry) => entry.status === "active").map((entry) => entry.name);
    }
    if (closed && engine.disposables.closed) return;
    // A notification: nothing awaits it. A listener that rejects goes on the error bus.
    const event = { scene: sceneScope?.sceneName ?? null, zone: zone.name, status, previous };
    void Promise.resolve(engine.hooks.callHook("zone:status", event)).catch((failure: unknown) =>
      report(zone, ZoneErrorCodes.HOOK_FAILED, failure),
    );
  }

  function report(zone: Zone, code: string, error: unknown): void {
    engine.errors.emit({
      level: "error",
      code,
      message: `[GWEN] zone "${zone.name}": ${error instanceof Error ? error.message : String(error)}`,
      source: `zone:${zone.name}`,
      error,
    });
  }

  /** Release everything a zone holds: all of it hangs on the zone scope. */
  function release(zone: Zone): void {
    const scope = zone.scope;
    zone.scope = null;
    try {
      scope?.dispose();
    } catch (error) {
      report(zone, ZoneErrorCodes.UNLOAD_FAILED, error);
    }
    setStatus(zone, "unloaded");
  }

  /** Build a zone: one scope under the scene scope, then its setup. */
  function load(zone: Zone): void {
    setStatus(zone, "loading");
    const scope = sceneScope?.run(
      () => new GwenScope(engine, { type: "zone", name: `zone:${zone.name}` }, sceneScope),
    );
    if (scope === undefined) return;
    zone.scope = scope;
    // `state`, `onUpdate` and `onUnload` come with the next ticket: accepted, never used.
    const context: ZoneContext<unknown> = {
      name: zone.name,
      state: undefined,
      onUpdate: () => {},
      onUnload: () => {},
    };
    engine.run(() => scope.run(() => zone.definition.options.setup(context)));
    setStatus(zone, "active");
  }

  // Streaming starts when the scene is entered, not while it is being built or preloaded.
  let entered = false;
  onEnter(() => void (entered = true));
  onExit(() => void (entered = false));

  // One pass per frame, owned by the scene scope: none while the scene is covered or asleep.
  sceneScope.hook("engine:before-update", () => {
    if (!entered) return;
    const focus = options.focus();
    let nearest: Zone | null = null;
    let nearestDistance = Infinity;
    for (let i = 0; i < list.length; i += 1) {
      const zone = list[i];
      if (zone === undefined) continue;
      const distance = distanceSquared(zone, focus);
      if (zone.status === "unloaded") {
        if (distance <= loadSquared && distance < nearestDistance) {
          nearest = zone;
          nearestDistance = distance;
        }
      } else if (distance > unloadSquared) {
        release(zone);
      }
    }
    if (nearest !== null) load(nearest);
  });

  // The zone scopes are children of the scene scope: they are gone when this runs.
  sceneScope.onCleanup(() => {
    closed = true;
    for (const zone of list) setStatus(zone, "unloaded");
  });

  return {
    get loaded() {
      return loaded;
    },
    status(name: string): GwenZoneStatus {
      const zone = byName.get(name);
      if (zone === undefined) {
        throw zoneError(
          ZoneErrorCodes.UNKNOWN,
          `Zone "${name}" is not in this useZones list. Known zones: ${[...byName.keys()].join(", ") || "none"}.`,
        );
      }
      return zone.status;
    },
  };
}
