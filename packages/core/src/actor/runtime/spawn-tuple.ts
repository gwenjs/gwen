import type { SpawnPlace } from "@gwenjs/schema";

import type { EntityId } from "../../engine/engine-api";
import { _applyTransformOpts } from "./place-write";
import type { PoseEngine } from "./spawn-pose";
import type { ActorDefinition, ActorPlugin } from "./types";

/** The props of an `init` that declares none. */
export type Bare = {} | null | undefined;

/** True for `Bare`, false for `unknown`: both take every value, only `Bare` distributes. */
export type IsBare<P> = unknown extends P
  ? 1 extends (P extends null ? 1 : 2)
    ? true
    : false
  : false;

/**
 * The arguments of a handle `spawn`: the props of `P`, then an optional place. A lone place is
 * accepted only where `P` takes no props.
 */
export type SpawnArgs<P> = 0 extends 1 & P
  ? [props?: P, place?: SpawnPlace]
  : [P] extends [void]
    ? [place?: SpawnPlace]
    : IsBare<P> extends true
      ? [props?: undefined, place?: SpawnPlace]
      : undefined extends P
        ? [props?: P, place?: SpawnPlace]
        : [props: P, place?: SpawnPlace];

/** The fields of `SpawnPlace`: the compiler refuses a missing one and an extra one. */
const PLACE_KEYS = { at: true, rotation: true, scale: true, parent: true } satisfies Record<
  keyof SpawnPlace,
  true
>;

/** A non-null, non-array object that holds `SpawnPlace` fields only. */
function readsAsPlace(value: unknown): value is SpawnPlace {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  for (const key in value) {
    if (!Object.prototype.hasOwnProperty.call(PLACE_KEYS, key)) return false;
  }
  return true;
}

/** True when `a` is the place: no `b`, no props taken, and `a` reads as a place. Else it is props. */
export function isLonePlace(
  a: unknown,
  b: SpawnPlace | undefined,
  takesProps: boolean,
): a is SpawnPlace {
  return b === undefined && !takesProps && readsAsPlace(a);
}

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
  /** Read at each spawn: a hot swap changes the prefab and the factory. */
  takesProps(): boolean;
}

/** The `spawn(props, place)` of each `defineActor` plugin. Not public. */
const placers = new WeakMap<object, Placer<unknown>>();

/** @internal Called by `defineActor`. */
export function registerPlacer<Props>(
  plugin: ActorPlugin<Props>,
  spawnAt: Placer<Props>["spawnAt"],
  takesProps: Placer<Props>["takesProps"],
): void {
  const placer: Placer<Props> = { spawnAt, takesProps };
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

/** A plugin read without its props type: the handle types checked the arguments. */
interface Spawnable {
  spawn(...args: unknown[]): EntityId;
}

/**
 * True when a lone argument of `definition` is its props, read at each call: a hot swap changes
 * the prefab and the factory. A plugin with no placer takes props when its prefab has an `init`.
 */
export function takesProps<Props>(definition: ActorDefinition<Props, unknown>): boolean {
  return placers.get(definition._plugin)?.takesProps() ?? definition._prefab.init !== undefined;
}

/**
 * The spawn of `ActorHandle.spawn(a, b)`. A plugin with no placer is placed after its spawn, and
 * despawned when the place fails.
 */
export function spawnFromHandle<Props>(
  engine: PoseEngine,
  definition: ActorDefinition<Props, unknown>,
  a: unknown,
  b: SpawnPlace | undefined,
): EntityId {
  const plugin = definition._plugin;
  const placer = placers.get(plugin);
  const lone = isLonePlace(a, b, takesProps(definition));
  const props = lone ? undefined : a;
  const place = lone ? a : b;
  if (placer !== undefined) return placer.spawnAt(props, place);
  const plain: Spawnable = plugin;
  const id = props === undefined ? plain.spawn() : plain.spawn(props);
  try {
    if (place) _applyTransformOpts(engine, engine.getPlacementBridge(), id, place);
  } catch (error) {
    plugin.despawn(id);
    throw error;
  }
  return id;
}
