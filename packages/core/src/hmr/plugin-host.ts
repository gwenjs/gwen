/**
 * @file What a plugin swap reads from the plugin registry of one engine. Dev only: the engine
 * writes it in its `__GWEN_DEV__` block.
 *
 * @module
 */

import type { GwenPlugin } from "../engine/engine-types.js";
import type { GwenEngineInstanceFacet } from "../engine/types/engine.js";

/** Read access to the registry of one engine. */
export interface PluginHost {
  /** The installed plugin object, or undefined. */
  named(name: string): GwenPlugin | undefined;
  /** Service keys the plugin `name` provided. */
  ownedKeys(name: string): string[];
}

const hosts = new WeakMap<GwenEngineInstanceFacet, PluginHost>();

/** Remember the registry access of `engine`. */
export function rememberPluginHost(engine: GwenEngineInstanceFacet, host: PluginHost): void {
  hosts.set(engine, host);
}

/** Registry access of `engine`. Undefined for an object that is not a GWEN engine. */
export function pluginHostOf(engine: GwenEngineInstanceFacet): PluginHost | undefined {
  return hosts.get(engine);
}
