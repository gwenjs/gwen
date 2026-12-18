import { GwenError } from "@gwenjs/schema";
import type { GwenZoneFocus, GwenZoneStatus, GwenZoneStreamer } from "@gwenjs/schema";
import { GwenScope } from "../../context/scope.js";
import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import { useEngine } from "../../engine/engine-local.js";
import { onEnter } from "../runtime/scene-context.js";
import type { ZoneContext, ZoneDefinition } from "./define-zone.js";
import { ZoneErrorCodes } from "./zone-codes.js";

export interface UseZonesOptions {
  readonly focus: () => GwenZoneFocus;
  /** A zone loads when the focus is at most this far from its area. */
  readonly loadDistance: number;
  /** A zone unloads when the focus is farther. Default: `loadDistance * 1.5`. */
  readonly unloadDistance?: number;
  /** Zones that may load at once. Default 1. */
  readonly maxLoading?: number;
}

export type UseZonesStreamer = Pick<GwenZoneStreamer, "loaded" | "status">;

interface Zone {
  readonly definition: ZoneDefinition<unknown>;
  readonly name: string;
  status: GwenZoneStatus;
  scope: GwenScope | null;
}

function distanceSquared({ definition }: Zone, focus: GwenZoneFocus): number {
  const { x, y, width, height } = definition.options.area;
  const dx = focus.x < x ? x - focus.x : focus.x > x + width ? focus.x - x - width : 0;
  const dy = focus.y < y ? y - focus.y : focus.y > y + height ? focus.y - y - height : 0;
  return dx * dx + dy * dy;
}

const zoneError = (code: string, message: string): GwenError =>
  new GwenError(code, message, { composable: "useZones" });

/**
 * Stream `zones` around a focus point, from a `defineScene()` factory, once the scene is entered.
 * One zone loads per frame. `load`, `distance`, `state`, `keepState` and the zone callbacks are
 * not used yet.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_SCENE_CONTEXT` outside a scene factory.
 * @throws {GwenError} `CORE:ZONE_OPTIONS` for a bad option or a zone listed twice, and
 * `CORE:ZONE_UNKNOWN` from `status()` for a name that is not in the list.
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
      `useZones needs loadDistance >= 0, unloadDistance >= loadDistance and maxLoading >= 1. Received ${[loadDistance, unloadDistance, maxLoading].join(", ")}.`,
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
    const zone: Zone = { definition, name, status: "unloaded", scope: null };
    list.push(zone);
    byName.set(name, zone);
  }
  let loaded: readonly string[] = []; // new array only on a change
  function setStatus(zone: Zone, status: GwenZoneStatus): void {
    const previous = zone.status;
    if (previous === status) return;
    zone.status = status;
    if (previous === "active" || status === "active") {
      loaded = list.filter((entry) => entry.status === "active").map((entry) => entry.name);
    }
    const event = { scene: sceneScope?.sceneName ?? null, zone: zone.name, status, previous };
    void Promise.resolve(engine.hooks.callHook("zone:status", event)).catch((error: unknown) =>
      engine.errors.emit({
        level: "error",
        code: ZoneErrorCodes.HOOK_FAILED,
        message: `[GWEN] zone "${zone.name}": ${error instanceof Error ? error.message : String(error)}`,
        source: `zone:${zone.name}`,
        error,
      }),
    );
  }
  // Streaming starts when the scene is entered, not while it is being built or preloaded.
  let entered = false;
  onEnter(() => void (entered = true));
  sceneScope.hook("engine:before-update", () => {
    if (!entered) return;
    const focus = options.focus();
    let nearest: Zone | null = null;
    let nearestDistance = Infinity;
    for (const zone of list) {
      const distance = distanceSquared(zone, focus);
      if (zone.status !== "unloaded") {
        if (distance <= unloadSquared) continue;
        zone.scope?.dispose(); // everything a zone holds hangs on its scope
        zone.scope = null;
        setStatus(zone, "unloaded");
      } else if (distance <= loadSquared && distance < nearestDistance) {
        nearest = zone;
        nearestDistance = distance;
      }
    }
    if (nearest === null) return;
    setStatus(nearest, "loading");
    const name = `zone:${nearest.name}`;
    const scope = sceneScope.run(() => new GwenScope(engine, { type: "zone", name }, sceneScope));
    nearest.scope = scope;
    const context: ZoneContext<unknown> = {
      name: nearest.name,
      state: undefined,
      onUpdate: () => {},
      onUnload: () => {},
    };
    const zone = nearest;
    engine.run(() => scope.run(() => zone.definition.options.setup(context)));
    setStatus(nearest, "active");
  });
  sceneScope.onCleanup(() => {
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
