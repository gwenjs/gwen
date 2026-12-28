/**
 * @file One copy of each package the build brought into the game, in the dev server (#2036).
 *
 * The entry resolves a framework provider from `@gwenjs/app`, so the page gets its own files, while
 * a pre-bundled plugin package holds a second copy: two module states per engine. A provider is
 * therefore pre-bundled through `@gwenjs/app`. A linked package a module declares is served from
 * its own files, so the optimizer keeps it as an import of each chunk that uses it. An installed
 * one is pre-bundled in the first run of the optimizer.
 */
import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { GwenApp } from "@gwenjs/app/resolve";
import type { Plugin } from "vite";
import { optimizerExternals } from "./plugins/engine-entry.js";

type DeclaredApp = Pick<
  GwenApp,
  "bootstrapDeclarations" | "pluginDeclarations" | "frameworkProviderSources" | "contractLinks"
>;

/** The real folder of the package of `specifier` seen from `from`, up the `node_modules` folders. */
function packageDir(specifier: string, from: string): string | undefined {
  const [first = "", second = ""] = specifier.split("/");
  const name = first.startsWith("@") ? join(first, second) : first;
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    const found = join(dir, "node_modules", name);
    if (existsSync(join(found, "package.json"))) return realpathSync(found);
    if (dirname(dir) === dir) return undefined;
  }
}

/**
 * The package specifiers this game installs from its declarations, each once. A path is not one.
 * `@gwenjs/core` is left out: `gwen()` lists its entries from the project root.
 */
function declaredPackages(app: DeclaredApp): string[] {
  const sources = [...app.bootstrapDeclarations, ...app.pluginDeclarations].map((row) => row.src);
  return [...new Set(sources)].filter(
    (src) =>
      !src.startsWith(".") &&
      !isAbsolute(src) &&
      src !== "@gwenjs/core" &&
      !src.startsWith("@gwenjs/core/"),
  );
}

/**
 * The `optimizeDeps.include` entries of the framework providers this game installs. One that does
 * not resolve from `root` through `@gwenjs/app` is left out: Vite would log it as an error.
 */
export function providerIncludes(app: DeclaredApp | undefined, root: string): string[] {
  const appDir = packageDir("@gwenjs/app", root);
  if (app === undefined || appDir === undefined) return [];
  const providers = app.frameworkProviderSources;
  return declaredPackages(app)
    .filter((src) => providers.has(src) && packageDir(src, appDir) !== undefined)
    .map((src) => `@gwenjs/app > ${src}`);
}

/** The declared packages that are no framework provider and resolve from `root`, by their folder. */
function modulePackages(app: DeclaredApp, root: string) {
  const installed: string[] = [];
  const linked: string[] = [];
  const providers = app.frameworkProviderSources;
  for (const src of declaredPackages(app)) {
    const dir = providers.has(src) ? undefined : packageDir(src, root);
    if (dir !== undefined) (dir.split(sep).includes("node_modules") ? installed : linked).push(src);
  }
  return { installed, linked };
}

/**
 * The imports the optimizer keeps: the engine entries, and each linked package a module declares.
 * A linked one is not pre-bundled, so it still hot swaps.
 */
export function prebundleExternals(app: DeclaredApp | undefined, root: string): string[] {
  const entries = optimizerExternals(app?.contractLinks);
  return app === undefined ? entries : [...entries, ...modulePackages(app, root).linked];
}

/**
 * What the `optimizeDeps` lists of `gwen()` cannot hold. Each installed declared package is named
 * before the first run of the optimizer: one found later starts a second run, and the entry then
 * fails to import a provider of the first run. A declared package a chunk imports is resolved from
 * the project root: the chunk sits in the cache folder, which can be outside the project.
 */
export function prebundlePlugin(app: () => DeclaredApp | undefined): Plugin {
  let root = "";
  let cache = "";
  return {
    name: "gwen:prebundle",
    enforce: "pre",
    config: {
      // After the other plugins: their `optimizeDeps.exclude` is then in the config.
      order: "post",
      handler(config) {
        const declared = app();
        if (declared === undefined) return;
        const excluded = config.optimizeDeps?.exclude ?? [];
        const { installed } = modulePackages(declared, config.root ?? process.cwd());
        const include = installed.filter(
          (src) => !excluded.some((name) => src === name || src.startsWith(`${name}/`)),
        );
        return { optimizeDeps: { include } };
      },
    },
    configResolved(config) {
      root = config.root;
      cache = `${config.cacheDir}/`;
    },
    resolveId(id, importer) {
      const declared = app();
      if (declared === undefined || importer?.startsWith(cache) !== true) return null;
      if (!declaredPackages(declared).includes(id)) return null;
      return this.resolve(id, join(root, "package.json"), { skipSelf: true });
    },
  };
}
