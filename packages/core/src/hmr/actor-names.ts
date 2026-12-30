/**
 * @file Dev only: which builds hold an actor name on an engine. The saved code of an actor takes
 * over its name once a save replaced every build that asked for the held definition.
 *
 * @module
 */

import type { ActorDefinition } from "../actor/runtime/types.js";
import { buildOf, savedSince, savesOf, savesSeen } from "../engine/builds.js";
import type { NameClaim } from "../engine/dev-seam.js";
import { unwrapEngine } from "../engine/engine-local.js";
import type { GwenPlugin } from "../engine/engine-types.js";
import { actorOwnerOf } from "./actor-installs.js";
import { sameActor, takeActor } from "./hot-replace-actor.js";

/** One build that asked for a name: each saved file it ran under, with its saves then. */
type Hold = readonly (readonly [key: string, saves: number])[];

/** What dev knows of a held actor name. */
interface Name {
  /** The saves of the engine when the name went from free to held. A takeover keeps them. */
  readonly since: number;
  /** The builds that asked for the held definition, by their files. */
  readonly builds: Map<string, Hold>;
  /** True once code a save replaced asked for this name: it may ask for the code of before. */
  replaced: boolean;
}

/** By engine, then actor name. */
const holds = new WeakMap<object, Map<string, Name>>();

/** True while a build of `held` is not saved, or the build that runs asks for `held` too. */
function isHeld(
  engine: object,
  builds: ReadonlyMap<string, Hold>,
  held: ActorDefinition<unknown, unknown>,
): boolean {
  const unsaved = [...builds.values()].some((files) =>
    files.every(([key, saves]) => savesOf(engine, key) === saves),
  );
  return (
    unsaved ||
    buildOf(engine).uses?.some((plugin) => {
      const asked = actorOwnerOf(plugin);
      return asked !== undefined && sameActor(asked, held);
    }) === true
  );
}

/**
 * Record the build that asks for the actor of `plugin`. `held` is the installed plugin of that
 * name: when the builds of `held` were all replaced, the actor of `plugin` takes it over.
 *
 * @returns `same` when `held` is this actor, or runs its code from now on: `use()` has nothing to do
 *   and nothing to say. `unsure` for another definition after a save. Else `other`: a first
 *   install, a plugin that is no actor, and a second actor of the name.
 */
export function claimName(
  engine: object,
  held: GwenPlugin | undefined,
  plugin: GwenPlugin,
): NameClaim {
  const next = actorOwnerOf(plugin);
  if (next === undefined) return "other";
  const real = unwrapEngine(engine);
  const names = holds.get(real) ?? new Map<string, Name>();
  holds.set(real, names);
  // A name nothing holds starts over: an `unuse` or a failed install left builds behind.
  const known = held === undefined ? undefined : names.get(plugin.name);
  const name = known ?? {
    since: savesSeen(engine),
    builds: new Map<string, Hold>(),
    replaced: false,
  };
  names.set(plugin.name, name);
  const build = buildOf(engine);
  name.replaced ||= build.replaced === true;
  if (held !== undefined) {
    const owner = actorOwnerOf(held);
    if (owner === undefined) return "other";
    if (!sameActor(owner, next)) {
      if (isHeld(engine, name.builds, owner) || !takeActor(owner, next)) {
        return name.replaced || savedSince(engine, name.since) ? "unsure" : "other";
      }
    }
  }
  const { keys } = build;
  name.builds.set(
    keys.join("\n"),
    keys.map((key) => [key, savesOf(engine, key)] as const),
  );
  return held === undefined ? "other" : "same";
}
