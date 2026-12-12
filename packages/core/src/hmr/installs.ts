/**
 * @file Install tracking behind hot-swapping a system. Dev only: `defineSystem` builds the
 * record and the control under `__GWEN_DEV__`, so a production build allocates neither. It still
 * creates three small helper closures per instance (`track`, `untrack`, `dropIsolation`) that
 * nothing calls.
 *
 * @module
 */

import { createEngineLocal } from "../engine/engine-local.js";
import {
  HOT_CONTROL,
  HOT_RECORD,
  type DefinitionRecord,
  type HotControl,
  type SystemInstallInfo,
} from "../system/runtime/dev-seam.js";
import type { DiscoverablePlugin } from "../system/runtime/define-system.js";

/** A `defineSystem` factory in a dev build. */
export interface HotFactory<Args extends unknown[]> {
  (...args: Args): DiscoverablePlugin;
  readonly [HOT_RECORD]: DefinitionRecord<Args>;
}

/** A plugin a `defineSystem` factory produced in a dev build. */
export interface HotPlugin extends DiscoverablePlugin {
  readonly [HOT_CONTROL]: HotControl;
}

function isHotFactory<Args extends unknown[]>(
  factory: (...args: Args) => DiscoverablePlugin,
): factory is HotFactory<Args> {
  return HOT_RECORD in factory;
}

function isHotPlugin(plugin: DiscoverablePlugin): plugin is HotPlugin {
  return HOT_CONTROL in plugin;
}

/** Installs of a factory. Undefined for a factory `defineSystem` did not make, or in a prod build. */
export function recordOf<Args extends unknown[]>(
  factory: (...args: Args) => DiscoverablePlugin,
): DefinitionRecord<Args> | undefined {
  return isHotFactory(factory) ? factory[HOT_RECORD] : undefined;
}

/** Swap control of a plugin. Undefined for a plugin `defineSystem` did not make. */
export function controlOf(plugin: DiscoverablePlugin): HotControl | undefined {
  return isHotPlugin(plugin) ? plugin[HOT_CONTROL] : undefined;
}

/** Installed systems of one engine, by scope id. Released by `stop()`. */
export const systemInstalls = createEngineLocal<Map<string, SystemInstallInfo>>(() => new Map());
