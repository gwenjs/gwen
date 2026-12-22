/**
 * @file Types of a prefab `init(props, set)`: the setter and the init function.
 * Game API of `@gwenjs/core/actor`. No runtime code.
 */

import type { InferComponent } from "../../schema";
import type { ComponentDef } from "../../system/runtime/define-system";

type NameOf<C> = C extends { readonly name: infer N extends string } ? N : string;

/** The message a novice reads when `set` gets a component the prefab does not hold. */
type NotInPrefab<C> =
  string extends NameOf<C>
    ? "set(): this component is not in the prefab"
    : `set(): component "${NameOf<C>}" is not in the prefab`;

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
}

/** `init(props, set)` of a prefab. Synchronous; it writes only through `set`. */
export type PrefabInit<Props, D extends ComponentDef> = (
  props: Props,
  set: PrefabSetter<D>,
) => void;

/**
 * The setter as the runtime builds it: a component, or the message string the type of `set` gives
 * a component the prefab does not hold. Every `PrefabSetter` is satisfied by it. @internal
 */
export type RuntimeSetter = (def: ComponentDef | string, patch: object) => void;
