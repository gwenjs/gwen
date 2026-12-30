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
  /** The folder of the local plugins: what a file there imports by value is installed. */
  readonly pluginsDir: string | false;
  /** The optional slots of the modules: one that is off says who turned it off. */
  readonly optionalSlots: GwenApp["optionalSlots"];
  /** A test run mocks what it wants: nothing is refused. Read on each import. */
  readonly underVitest: () => boolean;
}

/** What one load of the config installs, as the guard takes it. */
export function installedBy(
  config: Pick<ResolvedGwenConfig, "plugins" | "logger" | "localPluginsDir">,
  app: Pick<GwenApp, "modules" | "pluginDeclarations" | "bootstrapDeclarations" | "optionalSlots">,
  appManifest: string,
  underVitest: () => boolean,
): { declaredModules: string[]; unlisted: UnlistedOptions } {
  return {
    declaredModules: app.modules.map(({ name }) => name),
    unlisted: {
      appManifest,
      pluginDeclarations: [
        ...(config.plugins ?? []),
        ...(config.logger?.providers ?? []),
        ...app.pluginDeclarations,
        ...app.bootstrapDeclarations,
      ],
      pluginsDir: config.localPluginsDir ?? "src/plugins",
      optionalSlots: app.optionalSlots,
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

/** The imports and the `modules` entry that list the module of each of `pkgs`. */
export function listingLines(...pkgs: readonly string[]): string {
  const imports = pkgs.map((pkg) => `import ${bindingName(pkg)} from "${pkg}/module"`);
  const entries = pkgs.map((pkg) => `${bindingName(pkg)}()`);
  return `${imports.join(", ")} and modules: [${entries.join(", ")}]`;
}

/** What the refusal of `pkg` says after `<file> imports <spec>`, and its `Fix:` line. */
function refusal(pkg: string, manifest: unknown, peers: readonly string[]) {
  const kit = field(field(manifest, "gwen"), "type") === "kit";
  const list = (what: string) => `List ${what} in gwen.config.ts, or remove the import.`;
  if (peers.length === 0) {
    // A kit is not a plugin. The name of a plugin cannot be read without running the package.
    const plugin = ` Or, for its plugin alone: plugins: [{ src: "${pkg}", export: "<its plugin>" }], where <its plugin> is the name of the plugin the package exports, to fill in.`;
    const why = `, but "${pkg}" is not in modules and brought by no module. In gwen.config.ts: ${listingLines(pkg)}.`;
    return { why: kit ? why : why + plugin, fix: list(`"${pkg}"`) };
  }
  const needed = peers.map((peer) => `"${peer}"`).join(" and ");
  const why = `: "${pkg}" is used without its module and needs ${needed}. In gwen.config.ts: ${listingLines(...peers)}.`;
  const own = ` Or list the kit, which brings ${peers.length > 1 ? "them" : "it"}: ${listingLines(pkg)}.`;
  return {
    why: kit ? why + own : why,
    fix: list(kit ? `${needed}, or the kit "${pkg}",` : needed),
  };
}

/** What the refusal of `pkg` adds when a write turned off its optional slot, else nothing. */
function turnedOff(pkg: string, slots: GwenApp["optionalSlots"]): string {
  const slot = slots.find((each) => each.package === pkg && each.state === "off");
  if (slot?.state !== "off") return "";
  const { offBy } = slot;
  const brings = ` ${bindingName(slot.askedBy)}() brings it, and`;
  if (offBy.from === "module") {
    return `${brings} the module "${offBy.module}" turns it off: list the module.`;
  }
  // `modules.0.modules.kit.modules.camera` is written `kit: { modules: { camera: false } }`.
  const keys = offBy.at
    .split(".modules.")
    .slice(1)
    .map((key) => (bindingName(key) === key ? key : JSON.stringify(key)));
  const leaf = `${keys.at(-1)}: false`;
  const written = keys
    .slice(0, -1)
    .reduceRight((inner, key) => `${key}: { modules: { ${inner} } }`, leaf);
  return `${brings} ${written} turns it off: remove ${leaf}, or list the module.`;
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

/** The refusal of a value import of `spec` by the file `rel` of the root, or `null`. */
export function createUnlistedCheck(
  lookup: PackageBuildLookup,
  declared: ReadonlySet<string>,
  options: UnlistedOptions,
  /** The packages of the local plugin files, or `null` while one of them does not parse. */
  pluginImports: () => ReadonlySet<string> | null,
): (rel: string, spec: string) => Promise<ReturnType<typeof refusal> | null> {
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

  return async (rel, spec) => {
    const name = bareName(spec);
    const file = basename(rel);
    const exempt = rel === "gwen.config.ts" || file.includes(".test.") || file.includes(".spec.");
    if (name === null || exempt || options.underVitest()) return null;
    const found = await missingModule(name);
    if (found === null) return null;
    // Read at each refusal: no order of the transforms and no edit of a file is missed.
    const imported = pluginImports();
    if (imported === null || imported.has(name)) return null;
    const missing: string[] = [];
    // An optional module: the package asks only for the modules of its required peers.
    if (field(field(found.manifest, "gwen"), "moduleOptional") === true) {
      for (const peer of requiredPeers(found.manifest)) {
        if (imported.has(peer)) continue;
        if ((await missingModule(peer, found.folder)) !== null) missing.push(peer);
      }
      if (missing.length === 0) return null;
    }
    const refused = refusal(name, found.manifest, missing);
    return { ...refused, why: refused.why + turnedOff(name, options.optionalSlots) };
  };
}
