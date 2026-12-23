/**
 * @file The prefab spawn contract: what a prefab holds, how its `init` writes the spawn values, what
 * a spawn takes and where it is placed. Types only, no runtime code. `@gwenjs/core/actor`
 * re-exports the public ones.
 */

import type { ComponentDef, InferComponent } from "./component-types";
import type { EntityId } from "./entity";

type NameOf<C> = C extends { readonly name: infer N extends string } ? N : string;

/** The message a novice reads when `set` gets a component the prefab does not hold. */
type NotInPrefab<C> =
  string extends NameOf<C>
    ? "set(): this component is not in the prefab"
    : `set(): component "${NameOf<C>}" is not in the prefab`;

/**
 * The setter as the runtime builds it: a component, or the message string the type of `set` gives
 * a component the prefab does not hold. Every `PrefabSetter` is satisfied by it. @internal
 */
export type RuntimeSetter = ((def: ComponentDef | string, patch: object) => void) & {
  row: PrefabSetter<ComponentDef>["row"];
  at(x: number, y: number, rotation?: number): void;
  at3d(x: number, y: number, z: number, rotation?: Rotation3D): void;
};

/** A unit quaternion. */
type Rotation3D = Readonly<{ x: number; y: number; z: number; w: number }>;

/**
 * Writes the spawn values of one entity while `init` runs, before the entity exists.
 * Only the components of the prefab are accepted.
 */
export interface PrefabSetter<D extends ComponentDef> {
  /** Patch the row of `def`: the fields given replace the defaults of this spawn. */
  <C extends ComponentDef>(
    def: [C] extends [D] ? C : NotInPrefab<C>,
    // Written out, not `Partial<...>` or an alias: a type error then prints the fields.
    patch: { [K in keyof InferComponent<C>]?: InferComponent<C>[K] },
  ): void;
  /**
   * The row of `def` for this spawn, filled with its defaults: write its fields in place. A later
   * spawn reuses it, so do not keep it after `init` returns.
   */
  row<C extends ComponentDef>(def: [C] extends [D] ? C : NotInPrefab<C>): InferComponent<C>;
  /**
   * Start position and rotation (radians) of an actor spawn: its 2D transform is written before
   * the factory runs. The last call wins.
   */
  at(x: number, y: number, rotation?: number): void;
  /**
   * Start position and rotation (unit quaternion, identity by default) of an actor spawn on a 3D
   * engine: its 3D transform is written before the factory runs. Of `at` and `at3d`, the last
   * call wins. A place of the actor (`placeActor`, `useChildren().add`) beats it field by field.
   * It throws `CORE:SPAWN_POSE_3D_UNAVAILABLE` on a physics2d engine.
   */
  at3d(x: number, y: number, z: number, rotation?: Rotation3D): void;
}

/** `init(props, set)` of a prefab. Synchronous; it writes only through `set`. */
export type PrefabInit<Props, D extends ComponentDef> = (
  props: Props,
  set: PrefabSetter<D>,
) => void;

/** One prefab slot per component. Tuple methods stay as they are. */
export type PrefabEntries<E extends readonly ComponentDef[]> = {
  [I in keyof E]: { def: E[I]; defaults: Partial<InferComponent<E[I]>> };
};

/**
 * Defines the memory layout of an entity: a list of components + their default values.
 *
 * @template E - The components, one slot per name.
 * @template Props - What every spawn of the prefab takes. `void` when it has no `init`.
 */
export interface PrefabDefinition<E extends readonly ComponentDef[], Props = void> {
  /** Name of the prefab in error messages: `options.name`, or `'anonymous'` when it has none. */
  readonly __prefabName__: string;
  /** Declared components, in insertion order. */
  readonly components: PrefabEntries<E>;
  /**
   * The composed `init` of the prefab (base inits first, own last), or absent. Declared as a
   * method on purpose: its parameters are compared both ways, so a prefab of any props is also a
   * `PrefabDefinition<readonly ComponentDef[], unknown>`. @internal
   */
  init?(props: Props, set: RuntimeSetter): void;
}

/** The entity a spawn is placed under: its transform is relative to this entity. */
export interface SpawnParent {
  /** The entity of the parent. */
  readonly entityId: EntityId;
}

/** Where a spawn is placed. Every field is optional. */
export interface SpawnPlace {
  /** Local position `[x, y]` or `[x, y, z]`, in world units. In 3D, `z` is 0 when left out. @default [0, 0] */
  at?: [number, number] | [number, number, number];
  /** Local rotation in radians. In 3D, an angle about z. @default 0 */
  rotation?: number;
  /** Uniform scale or `[scaleX, scaleY]`. In 3D, a number scales z too and a pair leaves it at 1. @default 1 */
  scale?: number | [number, number];
  /** Parent entity — this entity's position is relative to the parent's world transform. In 3D, it needs a 3D transform. */
  parent?: SpawnParent;
}

/** The props of an `init` that declares none. @internal */
export type Bare = {} | null | undefined;

/** True for `Bare`, false for `unknown`: both take every value, only `Bare` distributes. @internal */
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
