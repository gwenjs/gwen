/**
 * @file Default modules of the app (Node.js only).
 *
 * Imported by `GwenApp` behind `@gwenjs/app/resolve`. The browser entry never reaches this file.
 * Strings only: this file does not import the packages it names. `GwenApp.setupModules` loads
 * each specifier from `@gwenjs/app`, as a framework provider is resolved, so the project
 * root does not list these packages.
 */

/** A module every project loads, named by the specifier its `defineGwenModule` default export is read from. */
export interface DefaultModule {
  /** Specifier the build loads the module from. */
  readonly module: string;
}

/**
 * Default modules, loaded after the built-in system, actor, scene and router modules and
 * before the modules of the project, in this order: the tween module, then the renderer base.
 * The renderer base declares `gwen:viewports` and `gwen:screen`, the plugins the entry installs first.
 */
export const DEFAULT_MODULES: readonly DefaultModule[] = [
  { module: "@gwenjs/core/tween/module" },
  { module: "@gwenjs/renderer-core/module" },
];

/** Plugin names the entry installs before the `plugins` of the config: `GwenApp.bootstrapDeclarations` holds them. */
export const BOOTSTRAP_PLUGIN_NAMES: ReadonlySet<string> = new Set([
  "gwen:viewports",
  "gwen:screen",
]);
