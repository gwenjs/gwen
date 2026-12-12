// Reaches the engine types through the public entry only (`.`).
import type { GwenProvides } from "../../../src/index";

type Provided = GwenProvides["tween:manager"];
type IsAny<T> = 0 extends 1 & T ? true : false;

/** False when the key resolves to a real type, true when it fell back to `any`. */
export const notAny: IsAny<Provided> extends false ? true : never = true;

/** `claim` exists on TweenManager only. */
export const hasClaim: Provided["claim"] extends (...args: never[]) => unknown ? true : never =
  true;
