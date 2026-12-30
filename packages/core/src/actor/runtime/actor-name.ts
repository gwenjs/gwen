/** @file What `defineActor` hands `use()` and the spawn helpers, keyed by the actor plugin. */

import { GwenActorError } from "../../core/error-classes/actor.js";
import type { ActorNamed } from "../../engine/plugin-install.js";
import { ActorErrorCodes } from "../../errors.generated.js";
import { registerPlacer } from "./spawn-tuple.js";
import type { ActorDefinition } from "./types.js";

/**
 * Register the placer of `definition` and mark its plugin: an actor name is one definition on an
 * engine, so `use()` refuses another one under it.
 */
export function sealActor<Props, PublicAPI>(
  definition: ActorDefinition<Props, PublicAPI>,
  spawnAt: Parameters<typeof registerPlacer<Props>>[1],
  takesProps: Parameters<typeof registerPlacer<Props>>[2],
): void {
  registerPlacer(definition._plugin, spawnAt, takesProps);
  const plugin: ActorNamed = definition._plugin;
  if (__GWEN_DEV__) plugin._file = () => definition.__actorFile__;
  plugin._twin = (other) => {
    if (other._twin === undefined) return;
    let files = "";
    if (__GWEN_DEV__) {
      const known = new Set([plugin._file?.(), other._file?.()]);
      known.delete(undefined);
      if (known.size > 0) files = ` (${[...known].join(", ")})`;
    }
    throw new GwenActorError(
      ActorErrorCodes.NAME_DUPLICATE,
      `Two actor definitions are named "${plugin.name}"${files}.`,
      {
        hint: __GWEN_DEV__
          ? "Rename one, or give it a prefix such as `platformer:`. A function that calls defineActor (a scene factory, a helper) makes a new definition at each call: define the actor once, at module scope. If you are moving the actor, save the old file too."
          : undefined,
      },
    );
  };
}
