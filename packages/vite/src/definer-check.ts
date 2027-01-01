/**
 * @file The `definers` of the modules in `gwen()` (#2068): what the scan of the scenes reads, and
 * the check that stops a build or the start of the dev server on a definer that is surely wrong.
 */
import * as path from "node:path";
import type { Plugin } from "vite";
import { GwenAppConfigError, type GwenApp } from "@gwenjs/app/resolve";
import type { AutoImport } from "@gwenjs/kit";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { findWrongDefiners, type DefinerDeps } from "./pipeline/definer-exports.js";
import type { ScanOptions } from "./scanners/index.js";

/** What a scan of a game reads with: its auto-imports and the definers of its modules. */
export function scanOptions(
  autoImports: readonly AutoImport[],
  app: GwenApp | undefined,
): ScanOptions {
  return { autoImports, definers: app?.definers ?? [] };
}

/** A package the game installed, not one it writes: Vite follows the link of a written one. */
function isInstalled(id: string): boolean {
  return id.split("\\").join("/").includes("/node_modules/");
}

/**
 * Throws `APP:CONFIG_INVALID`, with every definer of `app` that is surely wrong. Each `from` is
 * read from `gwen.config.ts` of the game. An installed package is not read: only its author can
 * repair it, and reading it costs each start of the game. No definer: nothing is resolved.
 * The error names the config file the load read, which can be a `.js`, `.mjs` or `.cjs` one.
 */
async function check(app: GwenApp, root: string, resolve: DefinerDeps["resolve"]): Promise<void> {
  const places = app.definerPlaces;
  const configImporter = path.join(root, "gwen.config.ts");
  const unresolved = new Set<string>();
  const wrong = await findWrongDefiners(
    places.map((place) => place.definer),
    {
      importer: configImporter,
      async resolve(specifier, importer) {
        const found = await resolve(specifier, importer);
        if (importer !== configImporter) return found;
        if (found === null) unresolved.add(specifier);
        else if (isInstalled(found.id)) return { id: found.id, external: true };
        return found;
      },
    },
  );
  const brought = new Set(
    app.modules.filter((each) => each.broughtBy !== undefined).map((each) => each.name),
  );
  const issues = wrong.flatMap(({ definer, reason }): GwenConfigIssue[] => {
    const place = places.find((each) => each.definer === definer);
    if (place === undefined) return [];
    const { module, index } = place;
    const missing = unresolved.has(definer.from);
    // A brought module can have a source the game does not see: pnpm keeps it beside its bringer.
    if (missing && brought.has(module)) return [];
    const expected = missing
      ? "an import source that resolves"
      : `a name that ${JSON.stringify(definer.from)} exports`;
    return [
      {
        path: `${module}.definers.${index}.${missing ? "from" : "call"}`,
        expected: `${expected}: repair "definers" of module ${JSON.stringify(module)}`,
        received: reason,
        owner: module,
      },
    ];
  });
  if (issues.length > 0) throw new GwenAppConfigError(app.configFile, issues);
}

/**
 * `gwen:definer-check`, with the resolver of Vite for the game.
 *
 * @param app - The modules of the load that prepares the build or the server.
 * @param root - The folder of the game of that load.
 */
export function definerCheckPlugin(app: () => GwenApp | undefined, root: () => string): Plugin {
  return {
    name: "gwen:definer-check",
    // After each other `buildStart`, which can fill what its `resolveId` reads.
    buildStart: {
      order: "post",
      sequential: true,
      async handler() {
        const current = app();
        if (current === undefined || this.environment.mode !== "build") return;
        await check(current, root(), (id, importer) => this.resolve(id, importer));
      },
    },
    // Before the new server takes the place of the old one: a refused restart keeps it.
    configureServer: {
      order: "post",
      async handler(server) {
        const current = app();
        if (current === undefined) return;
        const container = server.environments.client.pluginContainer;
        // `scan`: never the pre-bundled file of a package. Not in the public type of the options.
        const options = { isEntry: false, scan: true };
        await check(current, root(), (id, importer) => container.resolveId(id, importer, options));
      },
    },
  };
}
