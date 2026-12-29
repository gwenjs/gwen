/**
 * @file A relative `src` of a plugin declaration is read from the root of the game (#2125). The
 * entry is a virtual module, with no folder to start from: it imports the path from that root.
 */
import path from "node:path";
import type { GwenApp, ResolvedGwenConfig } from "@gwenjs/app/resolve";
import { GwenError, type PluginDeclaration } from "@gwenjs/schema";
import type { Plugin } from "vite";
import { RESOLVED_ENTRY_ID } from "./entry-gen.js";
import { ViteErrorCodes } from "./errors.generated.js";
import type { GwenFeaturesApi } from "./plugins/features.js";

/**
 * `src` as the entry imports it. A relative one is `/…` from `root` when the file is inside it,
 * else its absolute path: both with `/`. A package name or a `/…` path stays as written.
 */
export function pluginSrc(src: string, root: string, paths: typeof path = path): string {
  if (!src.startsWith("./") && !src.startsWith("../")) return src;
  const file = paths.resolve(root, src);
  const inside = paths.relative(root, file);
  const outside =
    inside === ".." || inside.startsWith(`..${paths.sep}`) || paths.isAbsolute(inside);
  return (outside ? file : `/${inside}`).split(paths.sep).join("/");
}

/** A declaration with a relative `src`, as written, and the file it names. */
interface Written {
  readonly src: string;
  readonly export: string | undefined;
  readonly file: string;
}

/** The declarations of one load, each relative `src` rooted. */
export interface RootedPlugins {
  readonly config: ResolvedGwenConfig;
  readonly declarations: PluginDeclaration[];
  readonly bootstrap: PluginDeclaration[];
  /** By the id the entry imports. */
  readonly written: ReadonlyMap<string, Written>;
}

/** Roots the declarations of the config (`plugins`, `logger.providers`) and of the modules. */
export function rootPlugins(
  root: string,
  config: ResolvedGwenConfig,
  app: Pick<GwenApp, "pluginDeclarations" | "bootstrapDeclarations">,
): RootedPlugins {
  const written = new Map<string, Written>();
  const rooted = (declarations: readonly PluginDeclaration[]): PluginDeclaration[] =>
    declarations.map((declaration) => {
      const src = pluginSrc(declaration.src, root);
      if (src === declaration.src) return declaration;
      const file = path.resolve(root, declaration.src);
      written.set(src, { src: declaration.src, export: declaration.export, file });
      return { ...declaration, src };
    });
  const { plugins, logger } = config;
  return {
    config: {
      ...config,
      ...(plugins && { plugins: rooted(plugins) }),
      logger: { ...logger, ...(logger.providers && { providers: rooted(logger.providers) }) },
    },
    declarations: rooted(app.pluginDeclarations),
    bootstrap: rooted(app.bootstrapDeclarations),
    written,
  };
}

function fileNotFound({ src, export: name, file }: Written): GwenError {
  const named = name === undefined ? "" : `, export "${name}",`;
  return new GwenError(
    ViteErrorCodes.PLUGIN_FILE_NOT_FOUND,
    `The plugin "${src}"${named} has no file: ${file} was tried.`,
    {
      composable: "gwen",
      hint: 'A relative "src" is read from the root of the game. A module of a package writes the name of its package, such as "my-kit/plugin".',
    },
  );
}

/**
 * Fails the build and the dev server when the entry imports a relative `src` that Vite finds no
 * file for. Vite resolves it: its extensions and `index` files count, and a file created later
 * is found on the next load.
 */
export function pluginSrcPlugin(
  rooted: () => RootedPlugins | undefined,
  features: Pick<GwenFeaturesApi, "stopScan"> | undefined,
): Plugin {
  return {
    name: "gwen:plugin-src",
    enforce: "pre",
    async resolveId(id, importer) {
      if (importer !== RESOLVED_ENTRY_ID) return null;
      const declaration = rooted()?.written.get(id);
      if (declaration === undefined) return null;
      const found = await this.resolve(id, importer, { skipSelf: true });
      if (found !== null) return found;
      // The modules that wait for the feature scan must not keep the failed build open.
      features?.stopScan(this.environment.name);
      throw fileNotFound(declaration);
    },
  };
}
