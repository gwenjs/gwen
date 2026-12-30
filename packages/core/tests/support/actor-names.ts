/** @file For `hot.test.ts`: definitions of an actor that say which code built an instance. */

import { GwenError } from "@gwenjs/schema";

import { defineActor } from "../../src/actor/runtime/define-actor.js";
import { definePrefab } from "../../src/actor/runtime/define-prefab.js";
import type { DefineActorOptions } from "../../src/actor/runtime/define-actor.js";
import type { EntityId } from "../../src/engine/engine-api.js";
import { defineComponent, Types } from "../../src/schema.js";

const Hp = defineComponent({ name: "ActorNameHp", schema: { hp: Types.f32 } });
export const Prefab = definePrefab([{ def: Hp, defaults: { hp: 1 } }]);

export interface Tagged {
  readonly tag: string;
}

/** A new definition of the actor `name`. Its api says `tag`: which code built the instance. */
export function actor(name: string, tag: string, options?: DefineActorOptions<void, Tagged>) {
  return defineActor(name, Prefab, (): Tagged => ({ tag }), options);
}

/** Which code built the actor `spawn` makes, or the code of the error it throws. */
export function tagOf(
  definition: ReturnType<typeof actor>,
  spawn: () => EntityId,
): string | undefined {
  try {
    const id = spawn();
    return definition._instances.get(id)?.api?.tag;
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
}

/** Spawn one actor through `definition` and read which code built it. */
export function spawned(definition: ReturnType<typeof actor>): string | undefined {
  return tagOf(definition, () => definition._plugin.spawn());
}
