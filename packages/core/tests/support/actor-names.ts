/**
 * @file Shared by `twin.test.ts` and `hot.test.ts`: definitions that say which code built an actor,
 * and what a refused second definition of a name must say.
 */

import { GwenError } from "@gwenjs/schema";
import { expect } from "vitest";

import { defineActor } from "../../src/actor/runtime/define-actor.js";
import { definePrefab } from "../../src/actor/runtime/define-prefab.js";
import type { DefineActorOptions } from "../../src/actor/runtime/types.js";
import type { EntityId } from "../../src/engine/engine-api.js";
import type { GwenEngine } from "../../src/engine/types/engine.js";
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

/** `error` is the refusal of a second actor named `name`. The hint is in a dev build only. */
export function expectTwin(error: unknown, name = "hero"): void {
  expect(error).toMatchObject({ name: "GwenActorError", code: "CORE:ACTOR_NAME_DUPLICATE" });
  expect(String(error)).toContain(`"${name}"`);
  if (__GWEN_DEV__) expect(String(error)).toContain("such as `platformer:`");
  else expect(String(error)).not.toContain("such as `platformer:`");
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

/** What the engine tells of a failure from now on: `scene:error` payloads and error bus events. */
export function failuresOf(engine: GwenEngine): {
  readonly scene: unknown[];
  readonly bus: { readonly code: string; readonly error: unknown }[];
} {
  const scene: unknown[] = [];
  const bus: { code: string; error: unknown }[] = [];
  engine.hooks.hook("scene:error", (payload) => void scene.push(payload));
  engine.errors.on((event) => void bus.push({ code: event.code, error: event.error }));
  return { scene, bus };
}
