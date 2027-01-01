/**
 * What each module of the graph is asked, to a fixed point. A take that counts asks its name of
 * its target, and an `export * from` passes on what is asked of its module. A module that is
 * whole, or unread, counts all its takes and passes every export.
 *
 * A name that is not an own export goes through `export *` to the targets that give it only. When
 * none does (no module has it, the target is external, unresolved or unread, the stars make a
 * cycle, or the name is `default`), the module counts whole: the reading missed something.
 */
import { reaches, type Asked, type ModuleReach } from "./reach.js";
import type { Takes } from "./takes.js";
import type { Exports } from "./tie.js";

export interface LinkedModule {
  /** `undefined`: the module is unread. */
  readonly reach: ModuleReach | undefined;
  readonly takes: Takes;
  /** Source to the id of the module it resolves to. None: external or unresolved. */
  readonly targets: ReadonlyMap<string, string>;
  /** Read when a definer says where its options are. */
  readonly exports?: Exports | undefined;
}

type Modules = ReadonlyMap<string, LinkedModule>;

/** True when the module `id` gives `name`, as its own export or by its stars. */
function gives(modules: Modules, id: string | undefined, name: string, seen: Set<string>): boolean {
  if (id === undefined || seen.has(id)) return false;
  seen.add(id);
  const module = modules.get(id);
  if (module?.reach === undefined) return false;
  if (module.reach.exports.has(name)) return true;
  return module.takes.stars.some((star) => gives(modules, module.targets.get(star), name, seen));
}

/** `whole`: the modules nothing of which can be left out, the game ones and those in a doubt. */
export function asksOf(modules: Modules, whole: ReadonlySet<string>): Map<string, Asked> {
  const asked = new Map<string, Asked>();
  /** The modules to read again. A set read as it grows: a module taken out can come back. */
  const queue = new Set(modules.keys());

  const askedOf = (id: string, module: LinkedModule): Asked => {
    let one = asked.get(id);
    if (one === undefined) {
      const unread = module.reach === undefined;
      one = { whole: unread || whole.has(id), all: false, names: new Set() };
      asked.set(id, one);
    }
    return one;
  };

  /** Asks `name` of the module `id`. `null`: every export. */
  const ask = (id: string | undefined, name: string | null): void => {
    if (id === undefined) return;
    const module = modules.get(id);
    if (module === undefined) return;
    const one = askedOf(id, module);
    if (one.whole) return;
    if (name === null) {
      if (one.all) return;
      one.all = true;
    } else {
      if (one.names.has(name)) return;
      one.names.add(name);
      const { reach, takes, targets } = module;
      const given =
        reach?.exports.has(name) ||
        (name !== "default" &&
          takes.stars.some((star) => gives(modules, targets.get(star), name, new Set([id]))));
      if (!given) one.whole = true;
    }
    queue.add(id);
  };

  for (const id of queue) {
    queue.delete(id);
    const module = modules.get(id);
    if (module === undefined) continue;
    const one = askedOf(id, module);
    const { reach, takes, targets } = module;
    for (const take of takes.takes) {
      if (one.whole || reaches(take.reach, one)) ask(targets.get(take.source), take.name);
    }
    for (const star of takes.stars) {
      const target = targets.get(star);
      if (one.whole || one.all) {
        ask(target, null);
        continue;
      }
      for (const name of one.names) {
        if (reach?.exports.has(name)) continue;
        if (gives(modules, target, name, new Set([id]))) ask(target, name);
      }
    }
  }
  return asked;
}
