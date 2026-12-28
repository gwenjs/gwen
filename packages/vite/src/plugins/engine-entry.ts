/**
 * Resolves an engine entry (`#gwen/<x>`) from the project root.
 * A plugin package in `node_modules` writes `#gwen/<x>` and declares no `imports` field. The
 * entry resolves to the project's core, never to a core nested in the plugin, so the plugin and
 * the project share one engine. A contract entry resolves the same way, to the file of the module
 * that implements it.
 */
import path from "node:path";
import type { Plugin } from "vite";
import { ENGINE_ENTRIES, engineEntryTarget } from "../pipeline/canonical.js";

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

/** @param links - The contract links of the project. Absent: the entries of core only. */
export function gwenEngineEntryPlugin(links?: () => ContractLinks | undefined): Plugin {
  let projectRoot = process.cwd();
  return {
    name: "gwen:engine-entry",
    enforce: "pre",
    configResolved(config) {
      projectRoot = config.root;
    },
    resolveId(id) {
      // A bare `#gwen` is not an entry.
      if (!id.startsWith(PREFIX)) return null;
      // A core entry wins over a link of the same name.
      const target = engineEntryTarget(id) ?? links?.()?.get(id.slice(PREFIX.length));
      if (target === undefined) return null;
      return this.resolve(target, path.join(projectRoot, "package.json"), { skipSelf: true });
    },
  };
}
