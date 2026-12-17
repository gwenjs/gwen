/**
 * `gwen:features`: sets the build flags of the optional engine features, so a game pays only for
 * what it uses.
 */
import type { Plugin } from "vite";
import type { FeaturesOption } from "../features/flags.js";

/** What the plugin decided, for tests and build reports. */
export interface GwenFeaturesApi {
  /** Feature name to its value in the last build of the environment. Empty in dev. */
  flags(environment?: string): ReadonlyMap<string, boolean>;
}

/**
 * The `gwen:features` plugin.
 *
 * @param _features - The `features` option of `gwen()`.
 */
export function gwenFeaturesPlugin(
  _features: () => FeaturesOption | undefined = () => undefined,
): Plugin<GwenFeaturesApi> {
  return {
    name: "gwen:features",
    enforce: "pre",
    api: { flags: () => new Map() },
  };
}
