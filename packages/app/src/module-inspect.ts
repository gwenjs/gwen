/** @file The one reading of a project, for `setupModules` and `inspect` (Node.js only). */

import path from "node:path";
import { createHooks } from "hookable";
import { createJiti } from "jiti";
import type { AnyGwenModule, GwenBuildHooks } from "@gwenjs/kit/module";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { pushModuleIssues, readConfigFile, readExplicitVariant } from "./config";
import type { ResolvedGwenConfig } from "./config";
import { readConstantCalls } from "./constant-calls";
import { linkContracts } from "./contracts";
import { resolveCoreBuild } from "./core-build";
import { readDefiners } from "./definers";
import { causeText } from "./error-codes";
import { FeatureRegistry } from "./features";
import type { FrameworkProviderTable } from "./framework-providers";
import { inferModuleName, scanLocalModuleFiles } from "./local-modules";
import { isModuleEntryValue, loadConfigEntries } from "./module-entry-value";
import { installedModules, resolveModuleGraph } from "./module-graph";
import type { InspectedSlot, InstalledModule, LoadFailure } from "./module-graph";
import { loadModule } from "./module-import";
import { loadDefaultModules, loadProviderModules } from "./module-load";
import { prepareModules, type LoadedModule } from "./module-prepare";
import { PackageGate } from "./package-gate";
import type { PackageIssue } from "./package-issues";
import type { GwenModuleEntry } from "./types";

/** A project as `GwenApp.inspect` reads it. */
export interface ProjectInspection {
  /** The modules as `GwenApp.modules` lists them. Empty when the modules bring each other. */
  readonly modules: readonly InstalledModule[];
  /** The errors and the tolerated versions, one for each kit and package. */
  readonly packages: readonly PackageIssue[];
  /** What is wrong in the config, in a local file and in a `load`. */
  readonly issues: readonly GwenConfigIssue[];
  /** Each slot of `optionalModule` that names its package. */
  readonly optionalSlots: readonly Readonly<InspectedSlot>[];
}

/** What a reading needs, and what it does with a module that does not load. */
interface Reading {
  readonly root: string;
  readonly providers: FrameworkProviderTable;
  readonly features: FeatureRegistry;
  readonly packages: PackageGate;
  readonly entries: () => LoadedModule[];
  readonly failed: LoadFailure;
}

interface Project {
  readonly defaults: LoadedModule[];
  readonly graph: Awaited<ReturnType<typeof resolveModuleGraph>>;
  readonly prepared: ReturnType<typeof prepareModules>;
  readonly picked: ReturnType<typeof resolveCoreBuild>;
  readonly linked: ReturnType<typeof linkContracts>;
  readonly constants: ReturnType<typeof readConstantCalls>;
  readonly definers: ReturnType<typeof readDefiners>;
  readonly runs: ReturnType<typeof prepareModules>["builtIn"];
  readonly issues: GwenConfigIssue[];
}

export async function readProject(config: ResolvedGwenConfig, reading: Reading): Promise<Project> {
  const { root, packages, failed } = reading;
  packages.checkListed(root);
  const loaded = reading.entries();
  if (config.localModulesDir !== false) {
    const dir = path.resolve(root, config.localModulesDir ?? "src/modules");
    let files: string[] = [];
    try {
      files = scanLocalModuleFiles(dir);
    } catch (error) {
      if (packages.throws) throw error;
      failed(error, [], { path: dir, owner: "@gwenjs/app" });
    }
    if (files.length > 0) {
      const jiti = createJiti(root, { fsCache: false, moduleCache: false });
      for (const file of files) {
        const inferred = inferModuleName(file, dir);
        const loadedMod = await loadModule(
          inferred,
          () => jiti.import(file, { default: true }),
          file,
        ).catch((error: unknown) => failed(error, [], { path: file, owner: inferred }));
        if (loadedMod === undefined) continue;
        const explicit = loadedMod.meta?.name;
        const name = typeof explicit === "string" && explicit !== "" ? explicit : inferred;
        const named: AnyGwenModule = { ...loadedMod, meta: { ...loadedMod.meta, name } };
        loaded.push({ name: named.meta.name, mod: named });
      }
    }
  }
  const defaults = await loadDefaultModules();
  const graph = await resolveModuleGraph(loaded, defaults, config, { root: packages.root, failed });
  packages.checkBrought(root, graph);
  const sources = await loadProviderModules(reading.providers);
  const prepared = prepareModules(config, defaults, graph.loaded, reading.features, sources);
  const picked = resolveCoreBuild(graph.loaded, readExplicitVariant(config));
  const runs = [...prepared.builtIn, ...prepared.users];
  const running = runs.map((run) => run.mod);
  const linked = linkContracts(running, config.contracts, readConfigFile(config));
  const constants = readConstantCalls(running);
  const definers = readDefiners(running);
  const read = [graph, prepared, picked, linked, constants, definers];
  const issues = read.flatMap((each) => each.issues);
  return { defaults, graph, prepared, picked, linked, constants, definers, runs, issues };
}

/** {@link readProject} for `GwenApp.inspect`: each problem is kept and the reading goes on. */
export async function inspectProject(
  config: ResolvedGwenConfig,
  options: { root: string; extra?: readonly GwenModuleEntry[] },
  providers: FrameworkProviderTable,
): Promise<ProjectInspection> {
  const entries = [...(config.modules ?? []), ...(options.extra ?? [])];
  const refused: GwenConfigIssue[] = [];
  pushModuleIssues(entries, refused);
  // By path: a `load` called again for other options keeps one issue.
  const failures = new Map<string, GwenConfigIssue>();
  const packages = new PackageGate(false);
  const { graph, runs, issues } = await readProject(config, {
    root: options.root,
    providers,
    packages,
    features: new FeatureRegistry(createHooks<GwenBuildHooks>()),
    // A value that is no module is refused above, and the others keep their index.
    entries: () =>
      entries.flatMap((entry, index) =>
        isModuleEntryValue(entry)
          ? loadConfigEntries([entry]).map((read) => ({ ...read, index }))
          : [],
      ),
    failed: (error, _slots, { path, owner }) => {
      const expected = "a module that loads";
      failures.set(path, { path, expected, received: causeText(error), owner });
      return undefined;
    },
  });
  return {
    modules: installedModules(graph, runs),
    packages: packages.list(graph.refused),
    issues: [...refused, ...failures.values(), ...issues],
    optionalSlots: graph.optional,
  };
}
