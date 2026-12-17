/**
 * `gwen:features`: sets the build flags of the optional engine features, so a game pays only for
 * what it uses.
 *
 * - `features.<name>` in the option: `true` keeps the feature, `false` leaves it out.
 * - Dev server: only the values the option fixes are defined. An absent flag reads as on.
 * - Build: every module of the graph is read, `node_modules` included. A use turns its flag on.
 *   The modules that read a flag wait for the end of the scan, then get the value: the flag
 *   follows what is bundled, not what is under `src/`.
 */
import type { Plugin } from "vite";
import { definesOf, planFeatures, resolveFeatures } from "../features/flags.js";
import type { FeaturePlan, FeaturesOption } from "../features/flags.js";
import { FeatureGraph } from "../features/graph.js";
import type { ScanTiming } from "../features/graph.js";
import { featureUsesIn, importSourcesOf } from "../features/scan.js";
import { flagEdits } from "../features/replace.js";

/** What the plugin decided, for tests and build reports. */
export interface GwenFeaturesApi {
  /** Feature name to its value in the last build of the environment. Empty in dev. */
  flags(environment?: string): ReadonlyMap<string, boolean>;
}

/**
 * The `gwen:features` plugin.
 *
 * @param features - The `features` option of `gwen()`.
 * @param timing - The idle limit of the scan and the clock it reads. Not an option of `gwen()`:
 *   only a test gives one. A scan that makes no progress for the limit fails the build with
 *   `VITE:FEATURE_SCAN_TIMEOUT`.
 */
export function gwenFeaturesPlugin(
  features: () => FeaturesOption | undefined = () => undefined,
  timing?: ScanTiming,
): Plugin<GwenFeaturesApi> {
  let build = false;
  let plan: FeaturePlan = planFeatures();
  /** Flags with no value before the scan. Empty in dev. */
  let open: ReadonlySet<string> = new Set();
  const graphs = new Map<string, FeatureGraph>();
  const graphOf = (name: string): FeatureGraph => {
    let graph = graphs.get(name);
    if (graph === undefined) {
      graph = new FeatureGraph(timing);
      graphs.set(name, graph);
    }
    return graph;
  };

  return {
    name: "gwen:features",
    enforce: "pre",

    api: {
      flags: (environment = "client") => graphs.get(environment)?.values ?? new Map(),
    },

    config(_userConfig, env) {
      build = env.command === "build";
      const option = features() ?? {};
      plan = planFeatures(option);
      if (!build) {
        // Dev: an absent flag reads as on. Only what the option fixes is defined.
        const fixed = new Map<string, boolean>();
        for (const [name, value] of Object.entries(option)) {
          if (value !== undefined) fixed.set(name, value);
        }
        open = new Set();
        return { define: definesOf(plan, fixed) };
      }
      const certain = resolveFeatures(plan, undefined);
      open = new Set(plan.table.filter((entry) => !certain.has(entry.name)).map((e) => e.flag));
      return { define: definesOf(plan, certain) };
    },

    async buildStart({ input }) {
      if (!build) return;
      const graph = graphOf(this.environment.name);
      graph.start(this.meta.watchMode);
      // Every entry is expected before any module can settle: a slow one is not left out.
      const entries = typeof input === "string" ? [input] : Object.values(input ?? {});
      for (const entry of entries) {
        const resolved = await this.resolve(entry, undefined, { isEntry: true });
        if (resolved !== null && resolved.external === false) graph.expect(resolved.id);
      }
    },

    moduleParsed(info) {
      if (!build) return;
      const graph = graphOf(this.environment.name);
      const fresh = graph.parsed(info.id, [...info.importedIds, ...info.dynamicallyImportedIds]);
      // An external import is never parsed. Until the bundler says so, it counts as a module
      // to wait for: ask it.
      for (const dependency of fresh) {
        if (dependency.startsWith("\0")) continue;
        this.resolve(dependency, info.id).then(
          (resolved) => {
            if (resolved === null || resolved.external !== false) graph.external(dependency);
          },
          () => graph.external(dependency),
        );
      }
    },

    // After the other plugins: the scan reads the text the bundler gets, auto-imports included.
    transform: {
      order: "post",
      async handler(code, id) {
        if (!build) return null;
        const graph = graphOf(this.environment.name);
        try {
          graph.record(id, featureUsesIn(code, id));
        } catch (error) {
          // The modules that wait for the scan must not keep the failed build open.
          graph.abort();
          throw error;
        }
        if (![...open].some((flag) => code.includes(flag))) return null;
        // This module reads a flag the scan decides: it waits for every other module. It is held
        // before it is parsed, so its imports are found and loaded here, or the scan would end
        // without them.
        for (const source of importSourcesOf(code, id)) {
          const resolved = await this.resolve(source, id);
          if (resolved === null || resolved.external !== false) continue;
          if (graph.discovered([resolved.id]).length > 0)
            this.load({ id: resolved.id }).catch(() => {});
        }
        const values = await graph.settle(id, (found) => resolveFeatures(plan, found));
        if (values === undefined) return null;
        return flagEdits(id, code, definesOf(plan, values)) ?? null;
      },
    },

    buildEnd(error) {
      if (!build) return;
      const graph = graphOf(this.environment.name);
      if (error !== undefined) graph.abort();
      else graph.finish((found) => resolveFeatures(plan, found));
    },
  };
}
