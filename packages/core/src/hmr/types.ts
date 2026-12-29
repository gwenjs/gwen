/**
 * @file Hot-reload report types shared by every `hotReplace*` function.
 *
 * Dev only. They are exported by `@gwenjs/core/hmr`: the Vite runtime maps a report to its
 * own codes, and plugin authors never read them.
 *
 * @module
 */

/** What kind of definition a hot replacement targeted. */
export type GwenHotKind = "system" | "actor" | "scene" | "layout" | "component" | "plugin" | "zone";

/**
 * Why a definition could not be swapped in place and the page has to reload.
 *
 * - `engine-not-running`: the engine is not `idle` or `running`.
 * - `component-layout-changed`: the component name or its field layout differs.
 * - `scene-set-changed`: the set of scenes differs.
 * - `plugin-in-use`: a plugin that does not name the swapped plugin requires a service it
 *   or of a plugin that requires it owns, or a scene or a plugin outside the swapped plugin
 *   and the plugins that name it read one of those services, or the name changed while a
 *   plugin still requires it by name. Nothing is removed.
 * - `extension-api-mismatch`: `engine.use` rejected a plugin that requires the swapped plugin
 *   with `CORE:PLUGIN_EXTENSION_API_MISMATCH`.
 * - `plugin-swap-failed`: `engine.unuse` of a plugin that requires the swapped plugin rejected,
 *   or the new plugin was not installed, or such a plugin could not be installed again.
 */
export type GwenHotReloadReason =
  | "engine-not-running"
  | "component-layout-changed"
  | "scene-set-changed"
  | "plugin-in-use"
  | "extension-api-mismatch"
  | "plugin-swap-failed";

/**
 * Outcome of one hot replacement.
 *
 * `applied` carries the number of installs that now run the new definition. Its `failed`, present
 * only when new code threw, is the number that do not. A zero `count` with no `failed` means
 * nothing was installed, so nothing changed. Its `detail`, when set, is `hot state not restored`.
 * `reload` asks the caller to reload the page and says why. Its `detail` names the first
 * difference when there is one.
 */
export type GwenHotReport =
  | {
      readonly status: "applied";
      readonly kind: GwenHotKind;
      readonly name: string;
      readonly count: number;
      readonly failed?: number;
      readonly detail?: string;
    }
  | {
      readonly status: "reload";
      readonly kind: GwenHotKind;
      readonly name: string;
      readonly reason: GwenHotReloadReason;
      readonly detail?: string;
    };
