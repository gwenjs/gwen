import type { GwenPlugin } from "../engine/engine-types.js";
import type { PluginHost } from "./plugin-host.js";
import type { GwenEngineStatsFacet } from "../engine/types/engine.js";

/** What a swap of `prevName` has to do besides replacing that plugin. */
export interface CascadePlan {
  /** Members in install order. The same plugin objects are installed again after the swap. */
  readonly members: readonly GwenPlugin[];
  /** Plugins outside the cascade that require a service of the swapped plugin or of a member. */
  readonly blockers: readonly string[];
}

/** The name an entry of `requires.plugins` points at. */
function requiredName(entry: string | { readonly name: string }): string {
  return typeof entry === "string" ? entry : entry.name;
}

/** Members and blockers of a swap of `prevName`. */
export function planCascade(
  engine: GwenEngineStatsFacet,
  host: PluginHost,
  prevName: string,
): CascadePlan {
  const installed: GwenPlugin[] = [];
  for (const name of engine.getStats().plugins) {
    const plugin = host.named(name);
    if (plugin !== undefined) installed.push(plugin);
  }
  const inside = new Set<string>([prevName]);
  const members: GwenPlugin[] = [];
  // One pass is enough: a plugin installs after every plugin it requires.
  for (const plugin of installed) {
    if (inside.has(plugin.name)) continue;
    const needs = (plugin.requires?.plugins ?? []).some((entry) => inside.has(requiredName(entry)));
    if (!needs) continue;
    inside.add(plugin.name);
    members.push(plugin);
  }
  const keys = new Set<string>();
  for (const name of inside) {
    for (const key of host.ownedKeys(name)) keys.add(key);
  }
  const blockers = installed
    .filter((plugin) => !inside.has(plugin.name))
    .filter((plugin) => (plugin.requires?.services ?? []).some((key) => keys.has(key)))
    .map((plugin) => plugin.name);
  return { members, blockers };
}
