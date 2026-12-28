/**
 * @file One copy of each package the build brought into the game, in the dev server (#2036).
 *
 * The entry resolves a framework provider from `@gwenjs/app`, so the page gets its own files, while
 * a pre-bundled plugin package holds a second copy: two module states per engine. A provider is
 * therefore pre-bundled through `@gwenjs/app`. A linked package a module declares is served from
 * its own files, so the optimizer keeps it as an import of each chunk that uses it. An installed
 * one, and each dependency the game sources import, is pre-bundled in the first run of the optimizer.
 */
import { existsSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { GwenApp } from "@gwenjs/app/resolve";
import type { Plugin, UserConfig } from "vite";
import { ENGINE_ENTRIES } from "./pipeline/canonical.js";
import { optimizerExternals } from "./plugins/engine-entry.js";

type DeclaredApp = Pick<
  GwenApp,
  | "autoImports"
  | "bootstrapDeclarations"
  | "pluginDeclarations"
  | "frameworkProviderSources"
  | "contractLinks"
>;

/** What of the resolved config names files the entry imports. */
interface GameSources {
  /** The folder of the local plugins. */
  readonly pluginsDir: string | false | undefined;
  readonly plugins: readonly { readonly src: string }[];
}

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

/** Each package of `specifiers` once. Not a path, nor `@gwenjs/core`, which `gwen()` lists itself. */
function packagesOf(specifiers: readonly string[]): string[] {
  return [...new Set(specifiers)].filter(
    (src) =>
      !src.startsWith(".") &&
      !isAbsolute(src) &&
      src !== "@gwenjs/core" &&
      !src.startsWith("@gwenjs/core/"),
  );
}

const declaredPackages = (app: DeclaredApp): string[] =>
  packagesOf([...app.bootstrapDeclarations, ...app.pluginDeclarations].map((row) => row.src));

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

/** The packages that are no framework provider and resolve from `root`, by their folder. */
function modulePackages(app: DeclaredApp, root: string, packages = declaredPackages(app)) {
  const installed: string[] = [];
  const linked: string[] = [];
  const providers = app.frameworkProviderSources;
  for (const src of packages) {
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
 * Patterns, from `root`, of the game files the entry imports: the scenes, the local plugins and the
 * declarations, of the config or of a module, that are a path.
 */
function gameEntries({ pluginsDir, plugins }: GameSources, root: string): string[] {
  const pattern = (file: string): string => relative(root, file).split(sep).join("/");
  const entries = ["src/scenes/*.ts", "!src/scenes/_*"];
  if (typeof pluginsDir === "string") {
    const dir = pattern(resolve(root, pluginsDir));
    entries.push(`${dir}/*.{ts,tsx}`, `!${dir}/*.{test.ts,test.tsx,d.ts}`);
  }
  for (const { src } of plugins) {
    if (!src.startsWith(".") && !isAbsolute(src)) continue;
    // `/src/x.ts` is read from the root, as the entry reads it; else a path is the file itself.
    const file = [join(root, src), ...(isAbsolute(src) ? [src] : [])]
      .flatMap((base) => ["", ".ts", ".tsx", ".js"].map((extension) => `${base}${extension}`))
      .find((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
    if (file !== undefined) entries.push(pattern(file));
  }
  return entries;
}

/**
 * What the crawl of the optimizer starts from when the config of the game names no
 * `optimizeDeps.entries`: the build input, else the pages. Naming entries replaces both, and the
 * folders Vite leaves out with them.
 */
function viteEntries(config: UserConfig): string[] {
  if (config.optimizeDeps?.entries !== undefined) return [];
  const { build } = config;
  const input = config.input ?? build?.rolldownOptions?.input ?? build?.rollupOptions?.input;
  if (input === undefined) return ["**/*.html", "!**/__tests__/**", "!**/coverage/**"];
  return typeof input === "string" ? [input] : Object.values(input);
}

/**
 * What the `optimizeDeps` lists of `gwen()` cannot hold. Each installed declared package is named
 * before the first run of the optimizer, and the crawl of that run starts from the game sources too:
 * a dependency found later starts a second run, and the entry can then fail to import a provider of
 * the first one. A declared package a chunk imports is resolved from the project root: the chunk
 * sits in the cache folder, which can be outside the project.
 */
export function prebundlePlugin(
  app: () => DeclaredApp | undefined,
  sources: () => GameSources,
): Plugin {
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
        const gameRoot = resolve(config.root ?? process.cwd());
        // A transform adds the import of an auto-import, so the crawl never reads it.
        const autoImported = declared.autoImports.map((row) => row.from);
        const named = packagesOf([...declaredPackages(declared), ...autoImported]);
        const { installed } = modulePackages(declared, gameRoot, named);
        // A pre-bundled chunk keeps `#gwen/<x>`: the module behind it must be in the first run.
        const engine = ENGINE_ENTRIES.map((entry) => entry.target).filter(
          (target) => packageDir(target, gameRoot) !== undefined,
        );
        const include = [...installed, ...engine].filter(
          (src) => !excluded.some((name) => src === name || src.startsWith(`${name}/`)),
        );
        const { bootstrapDeclarations: boot, pluginDeclarations: moduleRows } = declared;
        const plugins = [...sources().plugins, ...boot, ...moduleRows];
        const game = gameEntries({ ...sources(), plugins }, gameRoot);
        const entries = [...viteEntries(config), ...game];
        return { optimizeDeps: { include, entries } };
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
