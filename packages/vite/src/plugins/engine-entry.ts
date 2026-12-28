/**
 * Resolves an engine entry (`#gwen/<x>`) from the project root.
 * A plugin package in `node_modules` writes `#gwen/<x>` and declares no `imports` field. The
 * entry resolves to the project's core, never to a core nested in the plugin, so the plugin and
 * the project share one engine. A contract entry resolves the same way, to the file of the module
 * that implements it. An entry that is neither of core nor linked fails the build and the dev
 * server with `VITE:CONTRACT_ENTRY_MISSING`. Not under Vitest: a suite may mock that entry, and
 * Vitest resolves the mocked id.
 */
import path from "node:path";
import { GwenError } from "@gwenjs/schema";
import type { Plugin } from "vite";
import { ViteErrorCodes } from "../errors.generated.js";
import { ENGINE_ENTRIES, engineEntryTarget } from "../pipeline/canonical.js";
import { pathWithoutQuery } from "../pipeline/parse.js";
import type { GwenFeaturesApi } from "./features.js";

const PREFIX = "#gwen/";

/** The file behind each contract entry, by entry name. */
type ContractLinks = ReadonlyMap<string, string>;

/** Every entry id of a build: the ones of core, then one for each linked contract entry. */
export function entryIds(links: ContractLinks = new Map()): string[] {
  return [...ENGINE_ENTRIES.map((entry) => entry.id), ...[...links.keys()].map((n) => PREFIX + n)];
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

/** @param links - The contract links of the project. Absent: the entries of core only. */
export function gwenEngineEntryPlugin(links?: () => ContractLinks | undefined): Plugin {
  let projectRoot = process.cwd();
  let features: ScanStop | undefined;
  let underVitest = false;
  return {
    name: "gwen:engine-entry",
    enforce: "pre",
    configResolved(config) {
      projectRoot = config.root;
      const api: unknown = config.plugins.find((plugin) => plugin.name === "gwen:features")?.api;
      features = canStopScan(api) ? api : undefined;
      // The plugin of Vitest that hoists the mocks: in every server of a run, in no build.
      underVitest = config.plugins.some((plugin) => plugin.name === "vitest:mocks");
    },
    resolveId(id, importer) {
      // A bare `#gwen` is not an entry.
      if (!id.startsWith(PREFIX)) return null;
      // A core entry wins over a link of the same name.
      const target = engineEntryTarget(id) ?? links?.()?.get(id.slice(PREFIX.length));
      if (target === undefined) {
        // Left to Vitest: a mock answers it, or Vitest reports the import itself.
        if (underVitest) return null;
        // The modules that wait for the feature scan must not keep the failed build open.
        features?.stopScan(this.environment.name);
        const optimizer =
          this.environment.mode === "dev" ? this.environment.depsOptimizer : undefined;
        const from =
          importer === undefined ? undefined : importerName(projectRoot, importer, optimizer);
        throw missingEntry(id, from);
      }
      return this.resolve(target, path.join(projectRoot, "package.json"), { skipSelf: true });
    },
  };
}
