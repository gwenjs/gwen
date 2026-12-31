/**
 * Codegen helpers for the GWEN Vite plugin.
 * The package entry `@gwenjs/vite/internal` re-exports only the three public-internal names.
 */
import * as path from "node:path";
import type { GwenEngineConfig, PluginDeclaration } from "@gwenjs/schema";
import type { SceneInfo } from "./scanners/index.js";
import { sceneBinding } from "./scanners/scene-export.js";

/**
 * Resolved config the entry inlines.
 * Own keys other than the reserved set become `sections`.
 * The reserved set matches `RESERVED_KEYS` in `packages/app/src/app.ts:29`.
 * `plugins` and `logger.providers` are declarations the entry imports: they are not inlined.
 */
export interface EntryResolvedConfig {
  readonly engine: {
    readonly variant: GwenEngineConfig["variant"];
    readonly loop: string;
  };
  /** Declarations of `gwen.config.ts`, installed after the bootstrap ones and before the module ones. */
  readonly plugins?: readonly PluginDeclaration[];
  readonly logger?: {
    readonly minLevel?: string;
    /** Declarations of log providers. `createEngine` gets their instances. */
    readonly providers?: readonly PluginDeclaration[];
  };
}

/** Top-level keys that are not module sections. Same names as `packages/app/src/app.ts:29`. */
const RESERVED_CONFIG_KEYS = new Set([
  "modules",
  "engine",
  "logger",
  "vite",
  "hooks",
  "plugins",
  "viewports",
  "screen",
  "globalCss",
  "localPluginsDir",
  "localModulesDir",
  "mainScene",
  "contracts",
]);

function resolvedSections(resolved: EntryResolvedConfig): Record<string, unknown> {
  const sections: Record<string, unknown> = {};
  const entries: Array<[string, unknown]> = Object.entries(resolved);
  for (const [key, value] of entries) {
    if (RESERVED_CONFIG_KEYS.has(key)) continue;
    if (value !== undefined) sections[key] = value;
  }
  return sections;
}

/**
 * The one JSON object the browser reads config keys from: module sections, `viewports`, and `logger`
 * without its providers. `plugins`, `vite` and `hooks` never reach it.
 */
function configData(resolved: EntryResolvedConfig): Record<string, unknown> {
  const data = resolvedSections(resolved);
  const viewports: unknown = "viewports" in resolved ? resolved.viewports : undefined;
  if (viewports !== undefined) data.viewports = viewports;
  const { providers: _providers, ...logger } = resolved.logger ?? {};
  if (Object.keys(logger).length > 0) data.logger = logger;
  return data;
}

// ── Virtual module generation ─────────────────────────────────────────────────

export function generateScenesModule(scenes: SceneInfo[], mainScene: string | undefined): string {
  if (scenes.length === 0) {
    return [
      "export function registerScenes(_scenes) {}",
      "export const mainScene = undefined;",
    ].join("\n");
  }

  const imports = scenes
    .map((s) => {
      const binding = sceneBinding(s.relPath);
      const clause = s.isDefault ? binding : `{ ${s.className} as ${binding} }`;
      return `import ${clause} from ${JSON.stringify(s.relPath)};`;
    })
    .join("\n");
  const registrations = scenes
    .map((s) => {
      if (s.isFactory || s.isConst) {
        // `defineScene` result: `startScenes` runs its factory itself, once per engine.
        return `  scenes.register(${sceneBinding(s.relPath)});`;
      }
      // class (backward compat)
      return `  scenes.register(new ${sceneBinding(s.relPath)}(scenes));`;
    })
    .join("\n");

  const mainSceneValue = mainScene ? JSON.stringify(mainScene) : "undefined";

  return [
    imports,
    "",
    "export function registerScenes(scenes) {",
    registrations,
    "}",
    "",
    `export const mainScene = ${mainSceneValue};`,
  ].join("\n");
}

/**
 * `file` as a virtual module imports it: `/…` from the root of Vite when the file is inside it,
 * else its absolute path, both with `/`.
 */
export function fileAddress(file: string, root: string, paths: typeof path = path): string {
  const inside = paths.relative(root, file);
  const outside =
    inside === ".." || inside.startsWith(`..${paths.sep}`) || paths.isAbsolute(inside);
  return (outside ? file : `/${inside}`).split(paths.sep).join("/");
}

/**
 * Convert a CSS path of `gwen.config.ts` to an import path of a virtual module, which has no
 * folder to start from. A relative one is read from `projectRoot`, the folder of the game. A file
 * out of the root of Vite takes Vite's `/@fs/` prefix.
 */
export function toRootRelative(
  filePath: string,
  projectRoot: string,
  viteRoot = projectRoot,
): string {
  if (filePath.startsWith("/")) return filePath; // already root-relative or absolute URL
  const abs = path.resolve(projectRoot, filePath);
  const address = fileAddress(abs, viteRoot);
  if (address !== abs.split(path.sep).join("/")) return address;
  return `/@fs/${address.startsWith("/") ? address.slice(1) : address}`;
}

/**
 * Which core build the generated entry imports.
 * `"dev"` selects the dev-checked core (`<variant>-dev`), `"release"` the release core.
 */
export type EntryProfile = "dev" | "release";

function devProfile(profile: EntryProfile): boolean {
  return profile === "dev";
}

/** The module id the generated entry imports for the core glue. The server resolves the same string. */
export function wasmFactorySpecifier(variant: string, profile: EntryProfile): string {
  return `@gwenjs/core/wasm/${variant}${devProfile(profile) ? "-dev" : ""}/factory`;
}

/** Id of the resolved generated entry. `gwen:dev-strip` reads it: this module has no file name. */
export const RESOLVED_ENTRY_ID = "\0/@gwenjs/gwen-entry";

/**
 * The source of the factory's first argument, or `undefined` for no argument.
 * `options` are inlined as JSON. `optionsFrom` reads `__gwenConfig` at run time:
 * a key gives its value or `{}`, a map gives `{ field: value }` with a computed key,
 * so a field named `__proto__` stays an own property.
 */
function optionsArgument(declaration: PluginDeclaration): string | undefined {
  const from = declaration.optionsFrom;
  if (typeof from === "string") return `__gwenConfig[${JSON.stringify(from)}] ?? {}`;
  if (from !== undefined) {
    const fields = Object.entries(from).map(
      ([field, key]) => `[${JSON.stringify(field)}]: __gwenConfig[${JSON.stringify(key)}]`,
    );
    return `{ ${fields.join(", ")} }`;
  }
  return declaration.options !== undefined ? JSON.stringify(declaration.options) : undefined;
}

/** One static import per declaration, named `<prefix><index>`. A `devOnly` declaration has none: the entry imports it on demand. */
function declarationImports(declarations: readonly PluginDeclaration[], prefix: string): string[] {
  const lines: string[] = [];
  for (const [i, d] of declarations.entries()) {
    if (d.devOnly === true) continue;
    lines.push(
      d.export
        ? `import { ${d.export} as ${prefix}${i} } from ${JSON.stringify(d.src)};`
        : `import ${prefix}${i} from ${JSON.stringify(d.src)};`,
    );
  }
  return lines;
}

/** One install per declaration, in order. A `devOnly` one is imported inside an `if (__GWEN_DEV__)` block. */
function declarationInstalls(
  declarations: readonly PluginDeclaration[],
  prefix: string,
  devPrefix: string,
): string[] {
  const lines: string[] = [];
  for (const [i, d] of declarations.entries()) {
    const opts = optionsArgument(d);
    if (d.devOnly === true) {
      const factory = d.export ? `${devPrefix}${i}.${d.export}` : `${devPrefix}${i}.default`;
      lines.push(
        "  if (__GWEN_DEV__) {",
        `    const ${devPrefix}${i} = await import(${JSON.stringify(d.src)});`,
        `    await engine.use(${factory}(${opts ?? ""}));`,
        "  }",
      );
      continue;
    }
    lines.push(
      opts !== undefined
        ? `  await engine.use(${prefix}${i}(${opts}));`
        : `  await engine.use(${prefix}${i}());`,
    );
  }
  return lines;
}

function declarationAccept(index: number, declaration: PluginDeclaration): string {
  const opts = optionsArgument(declaration) ?? "";
  const call = opts === "" ? "()" : `(${opts})`;
  const nextFactory =
    declaration.export === undefined ? "mod.default" : `mod.${declaration.export} ?? mod.default`;
  const slot = `__gwenDecl${index}`;
  return [
    `  let ${slot} = () => _gwenPlugin${index}${call};`,
    `  import.meta.hot.accept(${JSON.stringify(declaration.src)}, (mod) => {`,
    `    const prev = ${slot};`,
    `    const next = mod === undefined ? undefined : () => (${nextFactory})${call};`,
    `    if (next !== undefined) ${slot} = next;`,
    "    return applyPluginUpdate(import.meta.hot, __gwenEngine, [prev], next === undefined ? undefined : [next]);",
    "  });",
  ].join("\n");
}

/**
 * Generates the `/@gwenjs/gwen-entry` virtual module source.
 *
 * Imports `@gwenjs/core` directly to prevent
 * esbuild from pre-bundling `@gwenjs/app` and creating duplicate `engineContext` singletons.
 * The browser bundle does not call module `setup`. It installs the resolved plugin list.
 *
 * @param hasScenesDir - Whether `src/scenes/` exists in the project.
 * @param declarations - Path-based plugin declarations collected at build time.
 * @param cssFiles     - Root-relative CSS paths to inject as top-level imports.
 * @param resolved     - Resolved GWEN config. Engine values and module sections are inlined.
 * @param profile      - Core build the entry imports. Defaults to `"release"`.
 * @param bootstrapDeclarations - Declarations the entry installs first, before `resolved.plugins`
 *   (`gwen:viewports` and `gwen:screen`, from the default modules). They are not hot-updated.
 */
export function generateEntryModule(
  hasScenesDir: boolean,
  declarations: PluginDeclaration[] = [],
  cssFiles: string[] = [],
  resolved: EntryResolvedConfig,
  profile: EntryProfile = "release",
  bootstrapDeclarations: PluginDeclaration[] = [],
): string {
  const lines: string[] = [];
  const variant = resolved.engine.variant;

  // First: it hears a throw of the files the entry imports.
  if (devProfile(profile)) {
    lines.push('import { entryRuns as __gwenEntryRuns } from "virtual:gwen/hmr-first";');
  }

  for (const css of cssFiles) {
    lines.push(`import ${JSON.stringify(css)};`);
  }

  lines.push(
    'import { createEngine } from "@gwenjs/core";',
    hasScenesDir
      ? 'import { WasmBridgeImpl, startScenes, holdWhenHidden } from "@gwenjs/core/bootstrap";'
      : 'import { WasmBridgeImpl, holdWhenHidden } from "@gwenjs/core/bootstrap";',
    ...bootstrapDeclarations.map((d, i) =>
      d.export
        ? `import { ${d.export} as _gwenBoot${i} } from ${JSON.stringify(d.src)};`
        : `import _gwenBoot${i} from ${JSON.stringify(d.src)};`,
    ),
    `import * as __gwenGlue from ${JSON.stringify(wasmFactorySpecifier(variant, profile))};`,
    'import { plugins as _localPlugins } from "virtual:gwen/local-plugins";',
  );

  if (hasScenesDir) {
    lines.push('import { registerScenes, mainScene } from "/@gwenjs/gwen-scenes";');
  }

  const configDeclarations = resolved.plugins ?? [];
  // An empty list stays empty: `[]` delivers nothing, an absent key keeps the console default.
  const providerList = resolved.logger?.providers;
  const providers = providerList ?? [];
  lines.push(
    ...declarationImports(configDeclarations, "_gwenCfg"),
    ...declarationImports(declarations, "_gwenPlugin"),
    ...providers.map((d, i) =>
      d.export
        ? `import { ${d.export} as _gwenLog${i} } from ${JSON.stringify(d.src)};`
        : `import _gwenLog${i} from ${JSON.stringify(d.src)};`,
    ),
    "",
    `const __gwenConfig = JSON.parse(${JSON.stringify(JSON.stringify(configData(resolved)))});`,
  );
  const logger =
    providerList !== undefined
      ? `{ ...__gwenConfig.logger, providers: [${providers.map((d, i) => `_gwenLog${i}(${optionsArgument(d) ?? ""})`).join(", ")}] }`
      : "__gwenConfig.logger";

  const dev = (...code: string[]) => (devProfile(profile) ? code : []);
  const inlined = JSON.stringify({ engine: resolved.engine, sections: resolvedSections(resolved) });
  const bootstrapLines: string[] = [
    "",
    "async function bootstrap() {",
    `  const __gwenResolved = ${inlined};`,
    "  const bridge = new WasmBridgeImpl();",
    `  await bridge.init(${JSON.stringify(variant)}, { glue: __gwenGlue, maxEntities: __gwenResolved.engine.maxEntities });`,
    "  let engine;",
    "  try {",
    `  engine = await createEngine({ ...__gwenResolved.engine, logger: ${logger}, _bridge: bridge, _ownsBridge: true });`,
    ...dev(
      "  __gwenEngine = engine;",
      "  if (import.meta.hot) watchPageErrors(engine, import.meta.hot);",
    ),
    "",
    ...bootstrapDeclarations.map(
      (d, i) => `  await engine.use(_gwenBoot${i}(${optionsArgument(d) ?? ""}));`,
    ),
    "",
    ...declarationInstalls(configDeclarations, "_gwenCfg", "_gwenCfgMod"),
    "",
    ...declarationInstalls(declarations, "_gwenPlugin", "_gwenMod"),
  ];

  bootstrapLines.push(
    "  for (const factory of _localPlugins) await engine.use(factory());",
    '  if (typeof __GWEN_HIDDEN_HOLD__ === "undefined" || __GWEN_HIDDEN_HOLD__) holdWhenHidden(engine, document);',
  );

  if (hasScenesDir) {
    bootstrapLines.push("", "  await startScenes(engine, registerScenes, mainScene ?? undefined);");
  }

  bootstrapLines.push(
    "",
    '  if (__gwenResolved.engine.loop === "external") {',
    "    await engine.startExternal();",
    "  } else {",
    "    await engine.start();",
    "  }",
    ...(devProfile(profile) ? ["  showStoredReload();"] : []),
    "  } catch (err) {",
    // Before `stop()`, which removes the messages of a game that ran.
    ...dev("    if (import.meta.hot) firstLoadFailed(import.meta.hot, err);"),
    "    if (engine) await engine.stop().catch(() => {});",
    "    throw err;",
    "  }",
    "}",
    "",
    "bootstrap().catch(err => {",
    '  console.error("[GWEN] Fatal:", err);',
    ...dev("  if (import.meta.hot) return firstLoadFailed(import.meta.hot, err);"),
    '  const pre = document.createElement("pre");',
    '  pre.style.cssText = "color:red;padding:2rem";',
    "  pre.textContent = `[GWEN] Fatal:\\n${err}`;",
    '  document.body.textContent = "";',
    "  document.body.appendChild(pre);",
    "});",
  );

  if (devProfile(profile)) {
    lines.push(
      'import { applyPluginUpdate, persistReload, recordNoBoundary, showStoredReload } from "virtual:gwen/hmr";',
      'import { firstLoadFailed, watchPageErrors } from "virtual:gwen/hmr";',
      "let __gwenEngine;",
      "__gwenEntryRuns();",
      "if (import.meta.hot) {",
      "  let __gwenLocal = _localPlugins;",
      '  import.meta.hot.accept("virtual:gwen/local-plugins", (mod) => {',
      "    const prev = __gwenLocal;",
      "    __gwenLocal = mod?.plugins ?? prev;",
      "    return applyPluginUpdate(import.meta.hot, __gwenEngine, prev, mod?.plugins);",
      "  });",
    );
    for (const [index, declaration] of declarations.entries()) {
      if (declaration.devOnly !== true) lines.push(declarationAccept(index, declaration));
    }
    lines.push(
      '  import.meta.hot.on("vite:beforeFullReload", (p) => recordNoBoundary(import.meta.hot, p?.triggeredBy || (p?.path === "*" ? undefined : p?.path)));',
      '  import.meta.hot.on("gwen:hmr-reload", (r) => persistReload(import.meta.hot, r));',
      "}",
    );
  }

  lines.push(...bootstrapLines);
  return lines.join("\n");
}
