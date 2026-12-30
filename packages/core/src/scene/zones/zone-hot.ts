/**
 * @file Dev only: the zone streamers a hot swap reaches. `useZones` writes it under `__GWEN_DEV__`,
 * so a production build keeps no streamer and swaps nothing.
 *
 * @module
 */

import type {
  GwenEngineHooksFacet,
  GwenEngineInstanceFacet,
  GwenEngineStatsFacet,
} from "../../engine/types/engine";
import type { ZoneDefinition } from "./define-zone.js";

/** The `source` of the errors a zone reports when it is rebuilt by a hot swap. */
export const ZONE_HOT_SOURCE = "zone-hot-swap";

/** The facets of the engine a hot swap reads: its state, its hooks and its frame stats. */
export type HotEngine = GwenEngineInstanceFacet & GwenEngineHooksFacet & GwenEngineStatsFacet;

/** What a hot swap needs from one `useZones` streamer. */
export interface HotStreamer {
  /** The engine the streamer runs on. */
  readonly engine: HotEngine;
  /**
   * Replace the definition of a zone with `next`: the zone whose definition a save linked to it
   * when `linked`, else the zone `next.zoneName`. True when that zone was loaded and is rebuilt.
   */
  swap(next: ZoneDefinition<unknown>, linked: boolean): boolean;
}

/** The streamers of the scenes that run, every engine. A streamer leaves when its scene scope is disposed. */
export const liveStreamers = /* @__PURE__ */ new Set<HotStreamer>();

/** The zones a swap rebuilds and that did not settle yet: their load errors name {@link ZONE_HOT_SOURCE}. */
export const swapped = /* @__PURE__ */ new WeakSet<object>();

/** The definition a save last gave each zone, by zone name, engines of the page all together. */
export const savedZones = /* @__PURE__ */ new Map<string, ZoneDefinition<unknown>>();

/** By version of a zone that a save linked: what those versions share. */
const versions = /* @__PURE__ */ new WeakMap<
  ZoneDefinition<unknown>,
  { latest: ZoneDefinition<unknown> }
>();

/** `next` is the saved version of `prev`. A version that comes back is the latest again. */
export function linkZone(prev: ZoneDefinition<unknown>, next: ZoneDefinition<unknown>): void {
  const shared = versions.get(prev) ?? { latest: next };
  shared.latest = next;
  versions.set(prev, shared).set(next, shared);
}

/** The version of `definition` saved last. Itself when no save linked it. */
export function latestZone(definition: ZoneDefinition<unknown>): ZoneDefinition<unknown> {
  return versions.get(definition)?.latest ?? definition;
}

/** True when a save replaced `definition`: a scene not rebuilt since still runs it. */
export function isReplaced(definition: ZoneDefinition<unknown>): boolean {
  return (savedZones.get(definition.zoneName) ?? definition) !== definition;
}
