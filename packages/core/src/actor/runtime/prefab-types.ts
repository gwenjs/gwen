/**
 * @file The setter as the prefab runtime builds it. The game types of a prefab `init`
 * (`PrefabSetter`, `PrefabInit`) live in `@gwenjs/schema`. No runtime code.
 */

import type { PrefabSetter } from "@gwenjs/schema";

import type { ComponentDef } from "../../system/runtime/define-system";

/**
 * The setter as the runtime builds it: a component, or the message string the type of `set` gives
 * a component the prefab does not hold. Every `PrefabSetter` is satisfied by it. @internal
 */
export type RuntimeSetter = ((def: ComponentDef | string, patch: object) => void) & {
  row: PrefabSetter<ComponentDef>["row"];
  at(x: number, y: number, rotation?: number): void;
  at3d(
    x: number,
    y: number,
    z: number,
    rotation?: Readonly<{ x: number; y: number; z: number; w: number }>,
  ): void;
};
