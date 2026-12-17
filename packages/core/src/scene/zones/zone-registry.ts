/**
 * Tables of the zone streamers.
 * `keptStates`: zone states that outlive their scene instance, per engine, by `scene/zone`.
 * `liveStreamers`: dev only, for hot reload. Each streamer leaves it when its scene scope is disposed.
 */
import type { ZoneDefinition } from "./define-zone.js";

/** What the dev hot swap needs from a streamer. */
export interface HotStreamer {
  /** Swap the definition of a zone by name. Returns true when the zone was loaded and is rebuilt. */
  swap(next: ZoneDefinition<unknown>): boolean;
}

/** Kept zone states per engine, by `scene/zone`. Dropped with the engine object. */
export const keptStates = /* @__PURE__ */ new WeakMap<object, Map<string, unknown>>();
/** Dev only: the live streamers of the page, every engine. Empty in production. */
export const liveStreamers = /* @__PURE__ */ new Set<HotStreamer>();
