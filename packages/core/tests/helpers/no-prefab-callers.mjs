/** A plain JavaScript call of `defineActor` with arguments the types reject. Not type checked. */
import { defineActor } from "../../src/actor/runtime/define-actor";

export function defineActorWith(...args) {
  return defineActor(...args);
}
