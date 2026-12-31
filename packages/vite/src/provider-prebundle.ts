/**
 * @file One copy of each package the build brought into the game, in the dev server (#2036).
 * The entry resolves a framework provider from `@gwenjs/app`, so the page gets its own files, while
 * a pre-bundled plugin package holds a second copy: two module states per engine. A provider is
 * therefore pre-bundled through `@gwenjs/app`. A linked package a module declares is served from
 * its own files, so the optimizer keeps it as an import of each chunk that uses it. An installed
 * one, and each dependency the game sources and the linked packages import, is pre-bundled in the
 * first run of the optimizer. The file behind a contract link follows the same rules. The package
 * of the repository of the game counts as linked; a package that does not resolve is warned of.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { GwenApp } from "@gwenjs/app/resolve";
import type { Plugin, Rolldown, UserConfig } from "vite";
import { gameFolder, movedRoot } from "./game-root.js";
import { NOW, type Swap } from "./load-state.js";
import { ENGINE_ENTRIES } from "./pipeline/canonical.js";
import { pathWithoutQuery } from "./pipeline/parse.js";
import type { RootedPlugins } from "./plugin-src.js";
import { optimizerExternals } from "./plugins/engine-entry.js";

type DeclaredApp = Pick<
  GwenApp,
  | "autoImports"
  | "bootstrapDeclarations"
  | "pluginDeclarations"
  | "frameworkProviderSources"
  | "contractLinks"
>;

/** A path, then the forms Vite reads it as when it has no extension. */
const EXTENSIONS = ["", ".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx"];

/** Before a linked package in an id of the crawl: `external` keeps the bare name as an import. */
const LINKED_ENTRY = "gwen:linked/";

/** What of the resolved config names files the entry imports. */
interface GameSources {
  /** The folder of the local plugins. */
  readonly pluginsDir: string | false | undefined;
  readonly plugins: readonly { readonly src: string }[];
}

/** What of a load names files the entry imports, each `src` as written. */
function gameSources(rooted: RootedPlugins | undefined): GameSources {
  const config = rooted?.config;
  const rows = [...(config?.plugins ?? []), ...(config?.logger?.providers ?? [])];
  return {
    pluginsDir: config && (config.localPluginsDir ?? "src/plugins"),
    // The crawl reads `./x` from the game, `/x` from the root of Vite.
    plugins: rows.map((row) => rooted?.written.get(row.src) ?? row),
  };
}

/** The name of the package of `specifier`. */
function packageName(specifier: string): string {
  const [first = "", second = ""] = specifier.split("/");
  return first.startsWith("@") ? `${first}/${second}` : first;
}

/** True when the nearest `package.json` from `root` up is `name` with `exports`, as Vite reads it. */
function isSelf(name: string, root: string): boolean {
  for (let dir = resolve(root); ; dir = dirname(dir)) {
    try {
      const manifest: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      if (typeof manifest !== "object" || manifest === null) return false;
      if (!("name" in manifest) || manifest.name !== name) return false;
      return "exports" in manifest && Boolean(manifest.exports);
    } catch {
      if (dirname(dir) === dir) return false;
    }
  }
}

/** The real folder of the package of `specifier` seen from `from`, up the `node_modules` folders. */
function packageDir(specifier: string, from: string): string | undefined {
  const name = packageName(specifier);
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

/** A row for the file behind each contract link: a specifier of a package, or a path. */
const linkRows = (app: DeclaredApp) => [...app.contractLinks.values()].map((src) => ({ src }));

const declaredPackages = (app: DeclaredApp): string[] => {
  const rows = [...app.bootstrapDeclarations, ...app.pluginDeclarations, ...linkRows(app)];
  return packagesOf(rows.map((row) => row.src));
};

/** The includes of the installed providers. Vite logs an error for one `@gwenjs/app` cannot find. */
export function providerIncludes(
  app: DeclaredApp | undefined,
  root: string,
  packages?: readonly string[],
): string[] {
  const appDir = packageDir("@gwenjs/app", root);
  if (app === undefined || appDir === undefined) return [];
  const providers = app.frameworkProviderSources;
  return (packages ?? declaredPackages(app))
    .filter((src) => providers.has(src) && packageDir(src, appDir) !== undefined)
    .map((src) => `@gwenjs/app > ${src}`);
}

/** The packages that are no framework provider: that of `root`, else by their folder from it. */
function modulePackages(app: DeclaredApp, root: string, packages = declaredPackages(app)) {
  const installed: string[] = [];
  const linked: string[] = [];
  const providers = app.frameworkProviderSources;
  for (const src of packages) {
    if (providers.has(src)) continue;
    const dir = packageDir(src, root);
    // Vite takes the package of the game before a copy in `node_modules`.
    if (isSelf(packageName(src), root)) linked.push(src);
    else if (dir !== undefined)
      (dir.split(sep).includes("node_modules") ? installed : linked).push(src);
  }
  return { installed, linked };
}

/** What the optimizer keeps as an import: engine entries, linked declared packages (they hot swap). */
export function prebundleExternals(app: DeclaredApp | undefined, root: string): string[] {
  const entries = optimizerExternals(app?.contractLinks);
  return app === undefined ? entries : [...entries, ...modulePackages(app, root).linked];
}

/**
 * Patterns, from `root`, the root of Vite, of the files the entry imports: the scenes, local
 * plugins and path rows of the game in `game`.
 */
function gameEntries({ pluginsDir, plugins }: GameSources, game: string, root: string): string[] {
  const pattern = (file: string): string => relative(root, file).split(sep).join("/");
  const scenes = pattern(resolve(game, "src/scenes"));
  const entries = [`${scenes}/*.ts`, `!${scenes}/_*`];
  if (typeof pluginsDir === "string") {
    const dir = pattern(resolve(game, pluginsDir));
    entries.push(`${dir}/*.{ts,tsx}`, `!${dir}/*.{test.ts,test.tsx,d.ts}`);
  }
  for (const { src } of plugins) {
    if (!src.startsWith(".") && !isAbsolute(src)) continue;
    // `/src/x.ts` is read from the root of Vite, as the entry reads it, else a path is the file
    // itself. `./src/x.ts` is read from the game.
    const file = [join(src.startsWith(".") ? game : root, src), ...(isAbsolute(src) ? [src] : [])]
      .flatMap((base) => [base, join(base, "index")])
      .flatMap((base) => EXTENSIONS.map((extension) => `${base}${extension}`))
      .find((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
    if (file !== undefined) entries.push(pattern(file));
  }
  return entries;
}

/**
 * One more entry of the crawl, which imports each of `linked`. No file of the game does: the entry
 * of GWEN does, and the crawl does not read it. A dependency of theirs found after the first run of
 * the optimizer starts a second one, which outdates the files the page holds.
 */
function linkedCrawl(linked: readonly string[]): Rolldown.Plugin {
  const entry = `\0${LINKED_ENTRY}`;
  return {
    name: "gwen:linked-crawl",
    options(options) {
      // The bundle of the optimizer runs this too, with its inputs as an object: left as it is.
      const { input } = options;
      if (!Array.isArray(input) || linked.length === 0) return null;
      return { ...options, input: [...input, entry] };
    },
    resolveId: (id) => (id === entry ? id : null),
    load: (id) =>
      id === entry
        ? linked.map((name) => `import ${JSON.stringify(LINKED_ENTRY + name)};`).join("\n")
        : null,
  };
}

/**
 * With no `optimizeDeps.entries` in the config: the build input, else the pages. Naming entries
 * replaces both, and the folders Vite leaves out with them.
 */
function viteEntries(config: UserConfig): string[] {
  if (config.optimizeDeps?.entries !== undefined) return [];
  const { build } = config;
  const input = config.input ?? build?.rolldownOptions?.input ?? build?.rollupOptions?.input;
  if (input === undefined) return ["**/*.html", "!**/__tests__/**", "!**/coverage/**"];
  return typeof input === "string" ? [input] : Object.values(input);
}

/**
 * What the `optimizeDeps` lists of `gwen()` cannot hold. The first run names each installed package
 * and crawls the game sources: a dependency found later starts a second run, and the entry can fail
 * to import from the first. A chunk's import is resolved from the root: the cache can be outside it.
 */
export function prebundlePlugin(
  app: () => DeclaredApp | undefined,
  rooted: () => RootedPlugins | undefined,
  folder: () => string,
  swap: Swap = NOW,
): Plugin {
  /** The folder of the game: packages and `package.json` are looked up from it. */
  let root = "";
  let cache = "";
  let named: string[] = [];
  /** The packages of the rows the entry imports, but the framework providers. */
  let imported: string[] = [];
  /** The files the crawl reads for a linked package: its entry, then each file they import. */
  const reached = new Set<string>();
  return {
    name: "gwen:prebundle",
    enforce: "pre",
    config: {
      // After the other plugins: their `optimizeDeps.exclude` is then in the config.
      order: "post",
      handler(config) {
        const declared = app();
        if (declared === undefined) return;
        const sources = gameSources(rooted());
        const excluded = config.optimizeDeps?.exclude ?? [];
        const written = resolve(config.root ?? process.cwd());
        // The game opened through a link is not moved: the root as written, and its lists.
        const moved = movedRoot(written, folder());
        const viteRoot = moved ? gameFolder(written) : written;
        const game = moved ? gameFolder(folder()) : written;
        const { bootstrapDeclarations: boot, pluginDeclarations: moduleRows } = declared;
        const rows = [...sources.plugins, ...boot, ...moduleRows, ...linkRows(declared)];
        // A transform adds the import of an auto-import, so the crawl never reads it.
        const autoImported = declared.autoImports.map((row) => row.from);
        // `gwen()` lists the providers and linked packages of the modules: the config's are here.
        const configured = packagesOf(sources.plugins.map((row) => row.src));
        const next = packagesOf([...rows.map((row) => row.src), ...autoImported]);
        swap.take(() => (named = next));
        const providers = declared.frameworkProviderSources;
        imported = packagesOf(rows.map((row) => row.src)).filter((src) => !providers.has(src));
        const { installed, linked } = modulePackages(declared, game, next);
        // A pre-bundled chunk keeps `#gwen/<x>`: the module behind it must be in the first run.
        const engine = ENGINE_ENTRIES.map((entry) => entry.target).filter(
          (target) => packageDir(target, game) !== undefined,
        );
        const include = [...installed, ...engine].filter(
          (src) => !excluded.some((name) => src === name || src.startsWith(`${name}/`)),
        );
        const read = gameEntries({ ...sources, plugins: rows }, game, viteRoot);
        const entries = [...viteEntries(config), ...read];
        const provided = providerIncludes(declared, game, configured);
        const rolldownOptions = {
          external: modulePackages(declared, game, configured).linked,
          plugins: [linkedCrawl(linked)],
        };
        return {
          optimizeDeps: { include: [...include, ...provided], entries, rolldownOptions },
        };
      },
    },
    configResolved(config) {
      const game = folder();
      swap.take(() => {
        root = game;
        cache = `${config.cacheDir}/`;
      });
    },
    // After each other `buildStart`, which can fill what its `resolveId` reads. Still before the
    // first run of the optimizer: it fails the start on an `include` not exported.
    buildStart: {
      order: "post",
      sequential: true,
      async handler() {
        const { environment } = this;
        if (environment.mode !== "dev" || environment.name !== "client") return;
        const from = join(root, "package.json");
        const found = await Promise.all(
          imported.map((src) => this.resolve(src, from, { skipSelf: true }).catch(() => null)),
        );
        const missing = imported.filter((_, index) => found[index] === null);
        const { optimizeDeps } = environment.config;
        optimizeDeps.include = (optimizeDeps.include ?? []).filter((id) => !missing.includes(id));
        swap.hold(() => {
          for (const name of new Set(missing.map(packageName))) {
            environment.logger.warn(
              `[gwen-vite] The package "${name}" does not resolve: install it, build it or check its "exports".`,
            );
          }
        });
      },
    },
    resolveId(id, importer, options) {
      const linked = id.startsWith(LINKED_ENTRY);
      // Only in the crawl: the dev server still reports the import of a file the page loads.
      if (linked || ("scan" in options && options.scan === true && reached.has(importer ?? ""))) {
        const specifier = linked ? id.slice(LINKED_ENTRY.length) : id;
        const from = linked ? join(root, "package.json") : importer;
        // One import that resolves nowhere fails the whole crawl, so it is kept as an import.
        return this.resolve(specifier, from, { skipSelf: true })
          .catch(() => null)
          .then((found) => {
            if (found === null) return { id, external: true };
            reached.add(pathWithoutQuery(found.id));
            return found;
          });
      }
      if (importer?.startsWith(cache) !== true || !named.includes(id)) return null;
      return this.resolve(id, join(root, "package.json"), { skipSelf: true });
    },
  };
}
