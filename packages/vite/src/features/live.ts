/**
 * The uses of a build the game reaches: a `ModuleText` of each module, `linkOf`, then `liveUses`.
 * An edge of the bundler that no source matches keeps its module whole and asks all of its target.
 */
import type { Rolldown } from "vite";
import { asksOf, type LinkedModule } from "./asks.js";
import type { DefinerFiles } from "./definer.js";
import type { ModuleImports } from "./module-imports.js";
import type { FeatureUse } from "./names.js";
import { reaches, type Asked, type ModuleReach } from "./reach.js";
import type { Take, Takes } from "./takes.js";
import { tieOf, type Exports, type Why } from "./tie.js";

/** Vite adds this import to a module that holds an `import()`, with no source in its text. */
const PRELOAD_HELPER = "\0vite/preload-helper.js";

const NOTHING: LinkedModule = {
  reach: undefined,
  takes: { takes: [], stars: [] },
  targets: new Map(),
};

const every = (source: string): Take => ({ source, name: null, reach: undefined, at: 0 });

/** What the text of one module asks of its sources, before the bundler resolves them. */
export interface ModuleText {
  readonly reach: ModuleReach | undefined;
  readonly takes: Takes;
  readonly imports: ModuleImports;
  /** A package module of a tree-shaken build: with no `reach`, every target of it is asked. */
  readonly cut: boolean;
  readonly exports?: Exports | undefined;
}

/** The links of one module, and the internal modules its static sources and `import()` load. */
export async function linkOf(
  context: Rolldown.PluginContext,
  id: string,
  { reach, takes, imports: { sources, required }, cut, exports }: ModuleText,
): Promise<{ readonly module: LinkedModule; readonly loads: readonly Rolldown.ResolvedId[] }> {
  const all = new Set([...sources, ...required, ...takes.takes.map((take) => take.source)]);
  const targets = new Map<string, string>();
  const loads: Rolldown.ResolvedId[] = [];
  await Promise.all(
    [...all, ...takes.stars].map(async (source) => {
      // An import and a `require` can give two files: the one not kept here stays unmatched.
      const call = !sources.includes(source) && required.includes(source);
      const options = call ? ({ kind: "require-call" } as const) : undefined;
      // A resolver that throws fails the build by itself, when the bundler asks it.
      const resolved = await context.resolve(source, id, options).catch(() => null);
      targets.set(source, resolved?.id ?? source);
      if (resolved?.external === false && sources.includes(source)) loads.push(resolved);
    }),
  );
  const asked =
    cut && reach === undefined ? { takes: [...targets.keys()].map(every), stars: [] } : takes;
  return { module: { reach, takes: asked, targets, exports }, loads };
}

/**
 * The uses the game reaches, each with what is asked of its module. `edges`: the imports the
 * bundler has for each parsed module. Nothing of a module of `whole`, an entry, is left out.
 */
export function liveUses(
  uses: ReadonlyMap<string, readonly FeatureUse[]>,
  links: ReadonlyMap<string, LinkedModule>,
  edges: ReadonlyMap<string, readonly string[]>,
  whole: ReadonlySet<string>,
  files: DefinerFiles,
  why?: Map<FeatureUse, Why>,
): Map<FeatureUse, Asked | undefined> {
  const modules = new Map<string, LinkedModule>();
  const kept = new Set(whole);
  for (const id of new Set([...links.keys(), ...edges.keys()])) {
    const { reach, takes, targets, exports } = links.get(id) ?? NOTHING;
    const matched = new Set(targets.values());
    const lost = (edges.get(id) ?? []).filter(
      (edge) => !matched.has(edge) && edge !== PRELOAD_HELPER,
    );
    if (lost.length > 0) kept.add(id);
    modules.set(id, {
      reach,
      takes: { takes: [...takes.takes, ...lost.map(every)], stars: takes.stars },
      targets: new Map([...targets, ...lost.map((edge): [string, string] => [edge, edge])]),
      exports,
    });
  }
  const asked = asksOf(modules, kept);
  const counts = tieOf(modules, whole, files, why);
  const live = new Map<FeatureUse, Asked | undefined>();
  for (const [id, list] of uses) {
    const one = asked.get(id);
    for (const use of list) if (counts(id, use) && reaches(use.reach, one)) live.set(use, one);
  }
  return live;
}
