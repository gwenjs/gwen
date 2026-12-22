import type { SpawnPlace } from "@gwenjs/schema";

import type { EntityId } from "../../engine/engine-api";
import type { ActorPlugin } from "./types";

/**
 * Call `plugin.spawn` with the props tuple.
 * A void props type takes no argument. Any other props type passes one object.
 */
export function spawnActor<Props>(plugin: ActorPlugin<Props>, props?: Props): EntityId {
  const args = (props === undefined ? [] : [props]) as Props extends void ? [] : [props: Props]; // boundary: ActorPlugin.spawn takes a rest tuple chosen by a conditional type on Props, which a generic call cannot build
  return plugin.spawn(...args);
}

/** A method, not a function type: its parameters are bivariant, so a placer of any `Props` fits. */
interface Placer<Props> {
  spawnAt(props: Props | undefined, place: SpawnPlace | undefined): EntityId;
}

/** The `spawn(props, place)` of each `defineActor` plugin. Not public. */
const placers = new WeakMap<object, Placer<unknown>>();

/** @internal Called by `defineActor`. */
export function registerPlacer<Props>(
  plugin: ActorPlugin<Props>,
  spawnAt: Placer<Props>["spawnAt"],
): void {
  const placer: Placer<Props> = { spawnAt };
  placers.set(plugin, placer);
}

/** @internal True when `spawnActorAt` writes the place of `plugin` before the factory. */
export function hasPlacer<Props>(plugin: ActorPlugin<Props>): boolean {
  return placers.has(plugin);
}

/**
 * Spawn with a place, written after the components and before the factory.
 * A plugin with no placer gets a plain spawn: the caller places it after.
 */
export function spawnActorAt<Props>(
  plugin: ActorPlugin<Props>,
  props: Props | undefined,
  place: SpawnPlace | undefined,
): EntityId {
  const placer = placers.get(plugin);
  return placer === undefined ? spawnActor(plugin, props) : placer.spawnAt(props, place);
}
