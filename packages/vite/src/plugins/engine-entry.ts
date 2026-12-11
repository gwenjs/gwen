/**
 * Resolves an engine entry (`#gwen/<x>`) from the project root.
 * A plugin package in `node_modules` writes `#gwen/<x>` and declares no `imports` field. The
 * entry resolves to the project's core, never to a core nested in the plugin, so the plugin and
 * the project share one engine.
 */
import path from "node:path";
import type { Plugin } from "vite";
import { engineEntryTarget } from "../pipeline/canonical.js";

export function gwenEngineEntryPlugin(): Plugin {
  let projectRoot = process.cwd();
  return {
    name: "gwen:engine-entry",
    enforce: "pre",
    configResolved(config) {
      projectRoot = config.root;
    },
    resolveId(id) {
      // A bare `#gwen` is not an entry.
      const target = engineEntryTarget(id);
      if (target === null) return null;
      return this.resolve(target, path.join(projectRoot, "package.json"), { skipSelf: true });
    },
  };
}
