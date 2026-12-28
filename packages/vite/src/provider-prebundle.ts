/**
 * @file One copy of each package the build brought into the game, in the dev server (#2036).
 *
 * The entry resolves a framework provider from `@gwenjs/app`, so the page gets its own files, while
 * a pre-bundled plugin package holds a second copy: two module states per engine. A provider is
 * therefore pre-bundled through `@gwenjs/app`. A linked package a module declares is served from
 * its own files, so the optimizer keeps it as an import of each chunk that uses it.
 */
import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { GwenApp } from "@gwenjs/app/resolve";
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

/**
 * The imports the optimizer keeps: the engine entries, and each linked package a module declares.
 * An installed one stays out of the list: Vite already pre-bundles one copy of it. A linked one is
 * not pre-bundled, so it still hot swaps.
 */
export function prebundleExternals(app: DeclaredApp | undefined, root: string): string[] {
  const entries = optimizerExternals(app?.contractLinks);
  if (app === undefined) return entries;
  const providers = app.frameworkProviderSources;
  const linked = declaredPackages(app).filter((src) => {
    const dir = providers.has(src) ? undefined : packageDir(src, root);
    return dir !== undefined && !dir.split(sep).includes("node_modules");
  });
  return [...entries, ...linked];
}
