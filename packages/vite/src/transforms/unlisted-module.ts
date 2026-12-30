/**
 * The `VITE:MODULE_NOT_LISTED` part of `gwen:variant-guard`: a package that exports a module and
 * that nothing installs, and the lines of `gwen.config.ts` that list it.
 */

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { GwenApp, ResolvedGwenConfig } from "@gwenjs/app/resolve";
import {
  bareName,
  field,
  type InstalledPackage,
  type PackageBuildLookup,
} from "./package-build.js";

export interface UnlistedOptions {
  /** `package.json` of `@gwenjs/app`: it and its `dependencies` come with every game. */
  readonly appManifest: string;
  /** Plugin declarations of the config and of the modules: the package of a `src` is installed. */
  readonly pluginDeclarations: readonly { readonly src: string }[];
  /** A test run mocks what it wants: nothing is refused. Read on each import. */
  readonly underVitest: () => boolean;
}

/** What one load of the config installs, as the guard takes it. */
export function installedBy(
  config: Pick<ResolvedGwenConfig, "plugins">,
  app: Pick<GwenApp, "modules" | "pluginDeclarations" | "bootstrapDeclarations">,
  appManifest: string,
  underVitest: () => boolean,
): { declaredModules: string[]; unlisted: UnlistedOptions } {
  return {
    declaredModules: app.modules.map(({ name }) => name),
    unlisted: {
      appManifest,
      pluginDeclarations: [
        ...(config.plugins ?? []),
        ...app.pluginDeclarations,
        ...app.bootstrapDeclarations,
      ],
      underVitest,
    },
  };
}

const RESERVED =
  "arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield".split(
    " ",
  );

/** The name the CLI gives the import of a module: `moduleBindingName` of gwenjs/cli. */
function bindingName(pkg: string): string {
  const joined = pkg
    .slice(pkg.lastIndexOf("/") + 1)
    .replace(/[^A-Za-z0-9_$]+(.)?/g, (_, next: string | undefined) => (next ?? "").toUpperCase());
  const camel = joined.charAt(0).toLowerCase() + joined.slice(1);
  if (camel === "") return "gwenModule";
  if ("0123456789".includes(camel.charAt(0))) return `_${camel}`;
  return RESERVED.includes(camel) ? `${camel}Module` : camel;
}

/** The import and the entry that list the module of `pkg`. */
export function listingLines(pkg: string): string {
  const name = bindingName(pkg);
  return `import ${name} from "${pkg}/module" and modules: [${name}()]`;
}

function frameworkPackages(appManifest: string): ReadonlySet<string> {
  const manifest: unknown = JSON.parse(readFileSync(appManifest, "utf-8"));
  const dependencies = field(manifest, "dependencies") ?? {};
  return new Set(["@gwenjs/app", ...Object.keys(dependencies)]);
}

function requiredPeers(manifest: unknown): string[] {
  const meta = field(manifest, "peerDependenciesMeta");
  return Object.keys(field(manifest, "peerDependencies") ?? {}).filter(
    (peer) => field(field(meta, peer), "optional") !== true,
  );
}

/** True when the file `rel` of the root may not import the package `name` by value. */
export function createUnlistedCheck(
  lookup: PackageBuildLookup,
  declared: ReadonlySet<string>,
  options: UnlistedOptions,
): (rel: string, name: string) => Promise<boolean> {
  const framework = frameworkPackages(options.appManifest);
  const planned = new Set(options.pluginDeclarations.map(({ src }) => bareName(src)));

  /** The package, asked for from `from`, when it is a module and nothing installs it. */
  async function missingModule(name: string, from?: string): Promise<InstalledPackage | null> {
    if (declared.has(name) || planned.has(name) || framework.has(name)) return null;
    const found = lookup.packageOf(name, from);
    if (found === null) return null;
    // A `./module` with no named default export holds no module to list.
    const own = field(field(field(await found.entry(), "default"), "meta"), "name");
    return typeof own === "string" && own !== "" && !declared.has(own) ? found : null;
  }

  return async (rel, name) => {
    const file = basename(rel);
    const exempt = rel === "gwen.config.ts" || file.includes(".test.") || file.includes(".spec.");
    if (exempt || options.underVitest()) return false;
    const found = await missingModule(name);
    if (found === null) return false;
    // An optional module: the package asks only for the modules of its required peers.
    if (field(field(found.manifest, "gwen"), "moduleOptional") !== true) return true;
    for (const peer of requiredPeers(found.manifest)) {
      if ((await missingModule(peer, found.folder)) !== null) return true;
    }
    return false;
  };
}
