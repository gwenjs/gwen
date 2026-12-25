/**
 * The component of an actor defined with no prefab. Dormancy (a pool release, a sleeping kept
 * scene) needs a component row: without one the entity stays awake in every live query.
 * The introspection service lists neither the component nor an entity that holds it alone.
 */

import { ACTOR_MARKER } from "../../engine/engine-component-registry";
import { defineComponent, Types } from "../../schema";
import { definePrefab, type AnyPrefab } from "./define-prefab";
import type { ActorCall } from "./types";

/** The build flag of the form with no prefab (undefined in tests and plain Node: on). */
export const ACTOR_WITHOUT_PREFAB: boolean =
  typeof __GWEN_ACTOR_WITHOUT_PREFAB__ !== "undefined" ? __GWEN_ACTOR_WITHOUT_PREFAB__ : true;

let marker: AnyPrefab | undefined;

/** The prefab shared by every actor defined with none, built by the first such definition. */
function markerPrefab(): AnyPrefab {
  marker ??= definePrefab([defineComponent({ name: ACTOR_MARKER, schema: { tag: Types.u32 } })]);
  return marker;
}

/** True for the prefab of an actor defined with none. */
export function isMarkerPrefab(prefab: AnyPrefab): boolean {
  return prefab === marker;
}

function isPrefab(value: unknown): value is AnyPrefab {
  return typeof value === "object" && value !== null && "__prefabName__" in value;
}

/**
 * The arguments of a `defineActor()` call with the marker put before the factory of a call with no
 * prefab. Any other call comes back untouched.
 */
export function withMarkerPrefab<Props, PublicAPI>(
  args: ActorCall<Props, PublicAPI>,
): ActorCall<Props, PublicAPI> {
  const [first, second, third] = args;
  if (typeof first === "function" && typeof second !== "function" && !isPrefab(second)) {
    return [markerPrefab(), first, second];
  }
  if (
    typeof first === "string" &&
    typeof second === "function" &&
    typeof third !== "function" &&
    !isPrefab(third)
  ) {
    return [first, markerPrefab(), second, third];
  }
  return args;
}
