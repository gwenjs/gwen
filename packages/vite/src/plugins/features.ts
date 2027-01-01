/**
 * `gwen:features`: sets the build flags of the optional engine features, so a game pays only for
 * what it uses.
 *
 * - `features.<name>` in the option: `true` keeps the feature, `false` leaves it out. A use of a
 *   feature set to `false` fails with `VITE:FEATURE_OFF`, in the build and on the dev server.
 *   A use the scan cannot read does not fail: the build warns and leaves the code out. Of
 *   `x[name](…)` of a `method` rule it does not warn: `engine.debug` lists it.
 * - Dev server: only the values the option fixes are defined. An absent flag reads as on.
 *   A pre-bundled chunk is package code, never the game: no use is read there.
 * - A definer with `optionsAt` (`features/definer.ts`): its calls are read, in both.
 *   In the build, the `defineScene` of its function that only passes the options on does not
 *   count (`features/tie.ts`).
 * - Build: every module of the graph is read, `node_modules` included. A use turns its flag on, in
 *   an installed package only when the game reaches it (`live.ts`).
 *   The modules that read a flag wait for the end of the scan, then get the value: the flag
 *   follows what is bundled, not what is under `src/`. A module that fails lets them go.
 * - A note says a flag is on to stay safe, when the author can act on it (`FeatureGraph.noted`).
 *   `engine.debug` prints one for each doubted feature and file, and why a definer's function
 *   keeps the doubt.
 * - A message names the line the author wrote: the scan reads the compiled text, so the source is
 *   read again, only to write one.
 */
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { Program } from "oxc-parser";
import type { Plugin, Rolldown } from "vite";
import { definersIn, sceneDefiners } from "../features/definer.js";
import type { ModuleDefiners, SceneDefiner } from "../features/definer.js";
import { definesOf, leftOutWarning, planFeatures, resolveFeatures } from "../features/flags.js";
import type { FeaturePlan, FeaturesOption, PlaceOf } from "../features/flags.js";
import { FeatureGraph } from "../features/graph.js";
import { linkOf } from "../features/live.js";
import { isMethodRule } from "../features/names.js";
import type { DeclaredRule, FeatureUse, ModuleFeatureInput } from "../features/names.js";
import { createPackageLookup, isPackageModule } from "../features/package-of.js";
import type { ScanTiming } from "../features/graph.js";
import { reaches, reachOf, type Asked } from "../features/reach.js";
import { featureUsesIn } from "../features/scan.js";
import { takesOf } from "../features/takes.js";
import { exportsOf } from "../features/tie.js";
import { isScriptModule, parseModule, pathWithoutQuery, scriptPath } from "../pipeline/parse.js";
import type { GwenDefiner } from "../pipeline/types.js";
import { flagEdits } from "../features/replace.js";
import { watchImports, watchLoad } from "./scan-stop.js";
import { RESOLVED_ENTRY_ID } from "../entry-gen.js";

/** What the plugin decided, for tests and build reports. */
export interface GwenFeaturesApi {
  /** Feature name to its value in the last build of the environment. Empty in dev. */
  flags(environment?: string): ReadonlyMap<string, boolean>;
  /**
   * Features that are on only because the scan could not read a use: for each one, its first use,
   * or its first one that is not silent (`x[name](…)` of a `method` rule) when it has one.
   * The file is relative to the project root. Empty in dev.
   */
  doubts(environment?: string): readonly FeatureUse[];
  /** The modules the last build walked the names of, relative to the root, sorted. */
  walked(environment?: string): readonly string[];
  /**
   * Stops the scan of the build of one environment: the modules that wait for it are let go, with
   * no value. For a plugin that fails a module the scan waits for.
   */
  stopScan(environment: string): void;
}

/**
 * The generated entry, the helpers the bundler writes, and `hookable`, which runs the hooks of the
 * engine with `hooks[i](...args)`: their calls are no use of a `method` rule.
 */
const runsNoMethod = (id: string, owner: string | undefined): boolean =>
  owner === "hookable" ||
  id === RESOLVED_ENTRY_ID ||
  id.startsWith("\0rolldown/") ||
  id.startsWith("\0vite/");

/** The path shown for a module: relative to the root when it is under it. */
function shownPath(root: string, id: string): string {
  if (id.startsWith("\0")) return id;
  const path = relative(root, id);
  return path.startsWith("..") || isAbsolute(path) ? id : path;
}

/**
 * The `gwen:features` plugin.
 *
 * @param features - The `features` option of `gwen()`.
 * @param modules - The features of the modules (`GwenApp.features.list()`), read when the config
 *   is resolved. Their rules turn their features on, except in the module's own packages.
 * @param folder - The folder of the game. Absent: the root of Vite.
 * @param timing - The idle limit of the scan and the clock it reads. Not an option of `gwen()`:
 *   only a test gives one. A scan that makes no progress for the limit fails the build with
 *   `VITE:FEATURE_SCAN_TIMEOUT`.
 * @param definers - The functions of packages that make what one of GWEN makes, read when the
 *   config is resolved. One with `optionsAt` has the options of its scene read at its calls.
 * @param debug - `engine.debug` of the config: the build prints the full list of notes.
 */
export function gwenFeaturesPlugin(
  features: () => FeaturesOption | undefined = () => undefined,
  timing?: ScanTiming,
  modules: () => readonly ModuleFeatureInput[] | undefined = () => undefined,
  folder?: () => string,
  definers: () => readonly GwenDefiner[] | undefined = () => undefined,
  debug: () => boolean | undefined = () => undefined,
): Plugin<GwenFeaturesApi> {
  let build = false;
  let root = process.cwd();
  let plan: FeaturePlan = planFeatures();
  /** The `features` option of the last `config`. */
  let option: FeaturesOption = {};
  /** The config sets a feature to `false`: a module that uses one is a failure. */
  let guarded = false;
  /**
   * Dev: by the config of each server, its plan. After a refused restart the last `config` is not
   * the one of the running server, and before the swap it is already the one of the new server.
   */
  const served = new WeakMap<object, { plan: FeaturePlan; guarded: boolean }>();
  /** Flags with no value before the scan. Empty in dev. */
  let open: ReadonlySet<string> = new Set();
  const packageOf = createPackageLookup();
  /** The definers that say where their options are. */
  let optioned: readonly SceneDefiner[] = [];
  /** By id, what each module has to do with them, for `sourceAt`. Dev: of a refused module. */
  const defined = new Map<string, ModuleDefiners | undefined>();
  /** The cache of the dependency optimizer, with `/`: its chunks are package code. */
  let cacheDir = "";
  /** The module is a chunk of the dependency optimizer. */
  const isPrebundled = (id: string): boolean =>
    cacheDir !== "" && id.split("\\").join("/").startsWith(cacheDir);
  /**
   * The rules that apply to a module: not the ones of its own package. A `method` rule follows no
   * export, so the package that owns its feature is not read for it either.
   */
  const rulesFor = (id: string, { rules, table } = plan): readonly DeclaredRule[] => {
    if (rules.length === 0) return rules;
    const owner = id.startsWith("\0") ? undefined : packageOf(pathWithoutQuery(id));
    const unread = runsNoMethod(id, owner);
    const owned = ({ feature }: DeclaredRule): boolean =>
      table.some((entry) => entry.name === feature && entry.owner === owner);
    return rules.filter(
      (rule) =>
        !(isMethodRule(rule) && (unread || owned(rule))) &&
        (owner === undefined || (rule.module !== owner && !rule.packages.includes(owner))),
    );
  };
  /** The package a module belongs to, or `undefined` for a virtual module. */
  const ownerOf = (id: string): string | undefined =>
    id.startsWith("\0") ? undefined : packageOf(pathWithoutQuery(id));
  /** The features the package of a module declares rules for: its own code does not turn them on. */
  const ownedBy = (id: string, { rules } = plan): ReadonlySet<string> => {
    const owner = ownerOf(id);
    if (owner === undefined) return new Set();
    return new Set(
      rules
        .filter((rule) => rule.module === owner || rule.packages.includes(owner))
        .map((rule) => rule.feature),
    );
  };
  const isPackage = (id: string): boolean => isPackageModule(id, root, packageOf);
  /**
   * The `file:line` of a use in the source of its module: `use.line` is a line of the compiled text.
   * It is the first use of the source with the same feature, `what` and kind of doubt, and, when the
   * use has a reach, one `asked` reaches. The file alone when the source cannot be read or shows
   * none. `of`: the plan whose rules found the use, in dev the one of its server.
   */
  const sourceAt = (use: FeatureUse, asked: Asked | undefined, of = plan): string => {
    const id = resolve(root, use.file);
    try {
      const source = readFileSync(id, "utf8");
      const { program } = parseModule(use.file, source);
      // Dev asks for no reach: there, a use in a function of a package has none to be matched with.
      const reach = use.reach === undefined ? undefined : reachOf(program, source);
      // The takes of the source: their offsets in the compiled text give other lines.
      const kit = defined.get(id);
      const found = featureUsesIn(
        source,
        use.file,
        rulesFor(id, of),
        ownerOf(id),
        ownedBy(id, of),
        () => program,
        reach,
        kit && { ...kit, takes: takesOf(program, reach) },
        use.held === undefined ? use.tie !== undefined : "held",
      ).find(
        (one) =>
          one.feature === use.feature &&
          one.what === use.what &&
          one.doubt === use.doubt &&
          one.quiet === use.quiet &&
          one.held?.binding === use.held?.binding &&
          one.held?.nth === use.held?.nth &&
          reaches(one.reach, asked),
      );
      return found === undefined ? use.file : `${use.file}:${found.line}`;
    } catch {
      // A virtual module has no file, and a source the parser refuses has no line.
      return use.file;
    }
  };
  /** The place writer of a build: the reach of a use is known once its graph has read it. */
  const placeIn =
    (graph: FeatureGraph): PlaceOf =>
    (use) =>
      sourceAt(use, graph.reached.get(use));
  /**
   * Dev: the definers of a module as its source writes them, the server having rewritten the
   * imports of the text the scan read. A source that cannot be read or parsed has none.
   */
  const definersOfSource = async (
    context: Rolldown.PluginContext,
    id: string,
  ): Promise<ModuleDefiners | undefined> => {
    const path = pathWithoutQuery(id);
    let takes;
    try {
      takes = takesOf(parseModule(path, readFileSync(path, "utf8")).program, undefined);
    } catch {
      return undefined;
    }
    return definersIn(context, optioned, id, takes, true);
  };
  const graphs = new Map<string, FeatureGraph>();
  /** By environment, the entries not watched yet: no parsed module imports them. */
  const unwatched = new Map<string, Rolldown.ResolvedId[]>();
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
      doubts: (environment = "client") => graphs.get(environment)?.doubts() ?? [],
      walked: (environment = "client") =>
        (graphs.get(environment)?.walked() ?? []).map((id) => shownPath(root, id)).sort(),
      stopScan: (environment) => graphs.get(environment)?.abort(),
    },

    configResolved(config) {
      cacheDir = `${config.cacheDir.split("\\").join("/")}/`;
      optioned = sceneDefiners(definers() ?? []);
    },

    // Before the plugins of the project, which may have a file transformed here.
    configureServer(server) {
      served.set(server.config, { plan, guarded });
    },

    config(userConfig, env) {
      // `vite.root` of the game is merged by now: `src` is not under it.
      root = folder?.() ?? resolve(userConfig.root ?? process.cwd());
      build = env.command === "build";
      option = features() ?? {};
      const scenes = statSync(join(root, "src", "scenes"), { throwIfNoEntry: false });
      plan = planFeatures(option, { scenes: scenes?.isDirectory() === true }, modules() ?? []);
      guarded = [...plan.fixed.values()].some((value) => !value.on);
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
      const inside: Rolldown.ResolvedId[] = [];
      unwatched.set(this.environment.name, inside);
      for (const entry of entries) {
        const resolved = await this.resolve(entry, undefined, { isEntry: true });
        if (resolved === null || resolved.external !== false) continue;
        graph.expect(resolved.id);
        inside.push(resolved);
      }
    },

    moduleParsed(info) {
      if (!build) return;
      const graph = graphOf(this.environment.name);
      const imports = [...info.importedIds, ...info.dynamicallyImportedIds];
      const fresh = graph.parsed(info.id, imports, info.isEntry, async (text) => {
        await Promise.resolve(); // The check of `watchImports` below asks first.
        return (await linkOf(this, info.id, text)).module;
      });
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
      // A resolver that threw fails the build by itself: nothing to add.
      watchImports(this, graph, info, new Set(fresh)).catch(() => {});
    },

    // After the other plugins: the scan reads the text the bundler gets, auto-imports included.
    transform: {
      order: "post",
      async handler(code, id) {
        if (!build) {
          // Dev reads no scan: only a module that uses a feature the config sets to `false` fails.
          // A pre-bundled chunk mixes packages, core included: it is never the game.
          if (isPrebundled(id)) return null;
          const own = served.get(this.environment.getTopLevelConfig()) ?? { plan, guarded };
          if (own.guarded) {
            const rules = rulesFor(id, own.plan);
            const owned = ownedBy(id, own.plan);
            let tree: Program | undefined;
            const parse = (): Program => (tree ??= parseModule(scriptPath(id), code).program);
            const named =
              isScriptModule(id) && optioned.some((definer) => code.includes(definer.call));
            const found = named
              ? await definersIn(this, optioned, id, takesOf(parse(), undefined), true)
              : undefined;
            const file = shownPath(root, id);
            const at = [parse, undefined, found] as const;
            const uses = featureUsesIn(code, file, rules, ownerOf(id), owned, ...at);
            try {
              resolveFeatures(own.plan, uses);
            } catch {
              // The module is refused: only now is its source read, to write the message.
              const written = found && (await definersOfSource(this, id));
              defined.set(pathWithoutQuery(id), written);
              resolveFeatures(own.plan, uses, (use) => sourceAt(use, undefined, own.plan));
            }
          }
          return null;
        }
        const graph = graphOf(this.environment.name);
        // Every reading of this text takes this one tree, dropped when the transform ends. The
        // imports it holds are kept for the check.
        let program: Program | undefined;
        const parse = (path: string): Program => {
          if (program !== undefined) return program;
          const tree = parseModule(path, code).program;
          graph.imports.read(id, code, () => tree);
          program = tree;
          return tree;
        };
        const waits = [...open].some((flag) => code.includes(flag));
        const packaged = isPackage(id);
        // With tree shaking off, or blind to PURE marks, a package module counts whole.
        const shake = this.environment.config.build.rolldownOptions.treeshake;
        const cut = packaged && (typeof shake === "object" ? shake.annotations : shake) !== false;
        const sourced =
          code.includes("import") ||
          code.includes("require") ||
          (code.includes("export") && code.includes("from"));
        /** No tree (a text this parser refuses): the module counts whole (`live.ts`). */
        const treeOf = (): Program | undefined => {
          try {
            return parse(scriptPath(id));
          } catch {
            return undefined;
          }
        };
        let loads: readonly Rolldown.ResolvedId[] = [];
        try {
          const tree = cut || waits || sourced ? treeOf() : undefined;
          const reach = cut && tree !== undefined ? reachOf(tree, code) : undefined;
          const takes = tree && takesOf(tree, reach);
          const found =
            takes && optioned.length > 0
              ? await definersIn(this, optioned, id, takes, false, graph.definers)
              : undefined;
          // A `?raw` of the file has no definer: it must not hide what the file has.
          if (found !== undefined) defined.set(pathWithoutQuery(id), found);
          const uses = featureUsesIn(
            code,
            shownPath(root, id),
            rulesFor(id),
            ownerOf(id),
            ownedBy(id),
            parse,
            reach,
            found,
            packaged && optioned.length > 0 && (debug() === true ? "held" : true),
          );
          const marked = uses.some((use) => use.tie !== undefined || use.held !== undefined);
          const walk = takes && { code, takes, marked };
          const text = tree &&
            walk && {
              reach,
              takes,
              imports: graph.imports.read(id, code, () => tree),
              cut,
              exports: optioned.length > 0 ? exportsOf(tree, isScriptModule(id), walk) : undefined,
            };
          // A module that waits is not parsed yet: the scan needs its links now.
          const link = text && waits ? await linkOf(this, id, text) : undefined;
          loads = link?.loads ?? [];
          graph.record(id, uses, link?.module, link ? undefined : text);
          // A use of a false feature in the game fails here. In a package, the end of the scan says.
          if (guarded && !packaged) resolveFeatures(plan, uses, placeIn(graph));
        } catch (error) {
          // The modules that wait for the scan must not keep the failed build open.
          graph.abort();
          throw error;
        }
        if (!waits) return null;
        // This module reads a flag the scan decides: it waits for every other module. It is held
        // before it is parsed, so its imports are found and loaded here, or the scan would end
        // without them.
        const current = graph.build;
        for (const entry of unwatched.get(this.environment.name)?.splice(0) ?? []) {
          watchLoad(this, graph, entry, current);
        }
        for (const resolved of loads) {
          if (graph.discovered([resolved.id]).length > 0) watchLoad(this, graph, resolved, current);
        }
        const values = await graph.settle(id, (found) =>
          resolveFeatures(plan, found, placeIn(graph)),
        );
        if (values === undefined) return null;
        return flagEdits(id, code, definesOf(plan, values), parse) ?? null;
      },
    },

    async buildEnd(error) {
      if (!build) return;
      const graph = graphOf(this.environment.name);
      graph.imports.clear();
      if (error !== undefined) graph.abort();
      else {
        await Promise.all(graph.linking);
        graph.finish((found) => resolveFeatures(plan, found, placeIn(graph)));
        // A late module, and the edges of one that waited, show after the values are given.
        graph.refuse(plan.fixed, placeIn(graph));
      }
      // A note: the flag is on to stay safe. None when the config says `true`: the author decided.
      for (const use of graph.noted(debug() === true)) {
        if (graph.values.get(use.feature) !== true || option[use.feature] === true) continue;
        this.info(
          `[gwen:features] "${use.feature}" is in the build to stay safe: ${placeIn(graph)(use)} may have ${use.what}. Set features.${use.feature} in gwen.config.ts to decide.`,
        );
      }
      // `engine.debug`: why the function of a definer does not pass its options on.
      const safe = (use: FeatureUse): boolean =>
        graph.values.get(use.feature) === true && option[use.feature] !== true;
      for (const { use, fn, ending } of graph.heldCalls(safe)) {
        const name = ownerOf(resolve(root, use.file));
        this.info(
          `[gwen:features] ${name}: \`${fn}\` keeps the four scene options in the build, at ${placeIn(graph)(use)}. ${ending}`,
        );
      }
      if (error !== undefined) return;
      // A warning: the config or a module fixes a doubted feature to `false`.
      for (const use of graph.doubts()) {
        if (graph.values.get(use.feature) === true || use.silent === true) continue;
        const warning = leftOutWarning(plan, use, placeIn(graph)(use));
        if (warning !== undefined) this.warn(warning);
      }
      // `engine.debug` lists what no warning speaks of.
      for (const use of debug() === true ? graph.silenced() : []) {
        if (graph.values.get(use.feature) === true) continue;
        this.info(
          `[gwen:features] "${use.feature}" is false: ${placeIn(graph)(use)} may have ${use.what}. The code of the feature is left out of the build.`,
        );
      }
    },
  };
}
