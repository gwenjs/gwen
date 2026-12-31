/**
 * Resolves an engine entry (`#gwen/<x>`) from the project root.
 * A plugin package in `node_modules` writes `#gwen/<x>` and declares no `imports` field. The
 * entry resolves to the project's core, never to a core nested in the plugin, so the plugin and
 * the project share one engine. A contract entry resolves the same way, to the file of the module
 * that implements it. An entry that is neither of core nor linked fails the build and the dev
 * server with `VITE:CONTRACT_ENTRY_MISSING`. Not under Vitest: a suite may mock that entry, and
 * Vitest resolves the mocked id.
 * An entry two modules implement with no choice fails the same imports with the `APP:CONFIG_INVALID`
 * of `gwen.config.ts`. Under Vitest it is a module that fails to load, so a mock still answers it.
 */
import path from "node:path";
import { GwenAppConfigError } from "@gwenjs/app";
import { GwenError, type GwenConfigIssue } from "@gwenjs/schema";
import type { Plugin } from "vite";
import { ViteErrorCodes } from "../errors.generated.js";
import { ENGINE_ENTRIES, engineEntryTarget } from "../pipeline/canonical.js";
import { pathWithoutQuery } from "../pipeline/parse.js";
import type { GwenFeaturesApi } from "./features.js";
import { gameRoot } from "../game-root.js";

const PREFIX = "#gwen/";

/** The file behind each contract entry, by entry name. */
type ContractLinks = ReadonlyMap<string, string>;

/** The entries that wait for a choice, by entry name: `GwenApp.contractClashes`. */
type ContractClashes = ReadonlyMap<string, { configFile: string; issue: GwenConfigIssue }>;

type ContractClash = NonNullable<ReturnType<ContractClashes["get"]>>;

/** The module behind an entry that waits, one id for all its importers. Loading it fails. */
const CLASH = "\0gwen:contract-clash/";

/**
 * Every entry id of a build: the ones of core, then one for each contract entry a module
 * implements, linked or `waiting` for a choice.
 */
export function entryIds(
  links: ContractLinks = new Map(),
  waiting: Iterable<string> = [],
): string[] {
  const names = [...links.keys(), ...waiting];
  return [...ENGINE_ENTRIES.map((entry) => entry.id), ...names.map((name) => PREFIX + name)];
}

/**
 * What the dependency optimizer keeps as an import. Vite hashes this list. Nothing imports the
 * `#gwen/<entry>?<file>` form: it gives the pre-bundled chunks a new address when a link changes,
 * so the browser does not keep a chunk that names the old file.
 */
export function optimizerExternals(links: ContractLinks = new Map()): string[] {
  return [...entryIds(links), ...[...links].map(([name, file]) => `${PREFIX}${name}?${file}`)];
}

/** The part of the api of `gwen:features` this plugin calls. */
type ScanStop = Pick<GwenFeaturesApi, "stopScan">;

function canStopScan(api: unknown): api is ScanStop {
  return (
    typeof api === "object" &&
    api !== null &&
    "stopScan" in api &&
    typeof api.stopScan === "function"
  );
}

/**
 * The part of the dependency optimizer of the dev server that names a chunk. Its shape, and not
 * the type of Vite: two copies of Vite in one program have two types of the dev environment.
 */
interface ChunkSources {
  isOptimizedDepFile(id: string): boolean;
  metadata: { depInfoList: readonly { file: string; src?: string | undefined }[] };
}

/**
 * The file that imports, from the project root. The dev server hands a chunk of the dependency
 * optimizer for a pre-bundled package: it is named by the entry file of that package.
 */
function importerName(root: string, importer: string, optimizer: ChunkSources | undefined): string {
  let file = pathWithoutQuery(importer);
  if (optimizer?.isOptimizedDepFile(importer) === true) {
    const source = optimizer.metadata.depInfoList.find((dep) => dep.file === file)?.src;
    // A chunk that several packages share has no source.
    if (source === undefined) return "a pre-bundled package";
    file = source;
  }
  if (!path.isAbsolute(file)) return file.replace("\0", "");
  return path.relative(root, file).split(path.sep).join("/");
}

function missingEntry(id: string, from: string | undefined): GwenError {
  const imported = from === undefined ? "" : `, imported by ${from},`;
  // The fix is part of the message: a production build drops a hint.
  return new GwenError(
    ViteErrorCodes.CONTRACT_ENTRY_MISSING,
    `"${id}"${imported} has no implementation. ` +
      `List in "modules" of gwen.config.ts a module that implements it.`,
    { composable: "gwen" },
  );
}

function clashError({ configFile, issue }: ContractClash, importers: string[]): GwenAppConfigError {
  const imported = importers.length === 0 ? "" : `, imported by ${importers.join(", ")}`;
  return new GwenAppConfigError(configFile, [{ ...issue, received: issue.received + imported }]);
}

/**
 * @param links - The contract links of the project. Absent: the entries of core only.
 * @param clashes - The entries that wait for a choice.
 */
export function gwenEngineEntryPlugin(
  links?: () => ContractLinks | undefined,
  clashes?: () => ContractClashes | undefined,
): Plugin {
  /** By clash id, a file that imports it: the one a build names. */
  const asked = new Map<string, string>();
  let projectRoot = process.cwd();
  let features: ScanStop | undefined;
  let underVitest = false;
  return {
    name: "gwen:engine-entry",
    enforce: "pre",
    configResolved(config) {
      projectRoot = gameRoot(config);
      const api: unknown = config.plugins.find((plugin) => plugin.name === "gwen:features")?.api;
      features = canStopScan(api) ? api : undefined;
      // The plugin of Vitest that hoists the mocks: in every server of a run, in no build.
      underVitest = config.plugins.some((plugin) => plugin.name === "vitest:mocks");
    },
    resolveId(id, importer) {
      // A bare `#gwen` is not an entry.
      if (!id.startsWith(PREFIX)) return null;
      const name = id.slice(PREFIX.length);
      // A core entry wins over a link of the same name.
      const target = engineEntryTarget(id) ?? links?.()?.get(name);
      if (target !== undefined) {
        return this.resolve(target, path.join(projectRoot, "package.json"), { skipSelf: true });
      }
      const clash = clashes?.()?.get(name);
      // Left to Vitest: a mock answers it, or Vitest reports the import or the load itself.
      if (underVitest) return clash === undefined ? null : CLASH + name;
      const optimizer =
        this.environment.mode === "dev" ? this.environment.depsOptimizer : undefined;
      const from =
        importer === undefined ? undefined : importerName(projectRoot, importer, optimizer);
      // A build loads a module once, whatever the number of its importers: one error for an entry.
      if (clash !== undefined && this.environment.mode === "build") {
        if (from !== undefined) asked.set(CLASH + name, from);
        return CLASH + name;
      }
      // The modules that wait for the feature scan must not keep the failed build open.
      features?.stopScan(this.environment.name);
      if (clash === undefined) throw missingEntry(id, from);
      throw clashError(clash, from === undefined ? [] : [from]);
    },
    load(id) {
      const clash = id.startsWith(CLASH) ? clashes?.()?.get(id.slice(CLASH.length)) : undefined;
      if (clash === undefined) return null;
      features?.stopScan(this.environment.name);
      let importers = [asked.get(id)];
      // Vitest: no importer was asked for, and the graph of the server holds them all.
      if (this.environment.mode === "dev") {
        const nodes = this.environment.moduleGraph.getModuleById(id)?.importers ?? [];
        importers = [...nodes].map((node) =>
          node.id === null ? undefined : importerName(projectRoot, node.id, undefined),
        );
      }
      const files = importers.filter((file) => file !== undefined);
      throw clashError(clash, files);
    },
  };
}
