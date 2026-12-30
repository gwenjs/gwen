import { saveBuild } from "../engine/builds.js";
import type { ZoneDefinition } from "../scene/zones/define-zone.js";
import { linkZone, liveStreamers, savedZones } from "../scene/zones/zone-hot.js";
import { settle } from "./frame.js";
import type { GwenHotReport } from "./types.js";

/**
 * Rebuild a saved zone in every `useZones` streamer, on every engine, with its new definition.
 *
 * With `prev`, the zones rebuilt are those that stream a version of `prev`, and a `useZones` that
 * lists `prev` later streams `next`. A zone of another file with the same name keeps its code.
 * Without `prev`, the zone is found by `next.zoneName`.
 *
 * A loaded zone unloads and loads again on the next frame: its new `setup` runs once, its entities
 * are made again, and its state stays, even with `keepState: false`. A zone that is not loaded, or
 * that no streamer lists, takes the new definition for its next load. A setup that throws is
 * reported as `CORE:ZONE_LOAD_FAILED` on a later frame and the zone is `failed` until the next save.
 * An engine that is not `idle` or `running` is left alone, and so is every engine in a production
 * build, where no streamer is recorded. A swap asked during a frame applies after that frame.
 *
 * @param next - The definition `defineZone` returned after the edit.
 * @param prev - The definition `defineZone` returned before the edit, with the same name.
 * @returns `applied`, with the number of zones rebuilt.
 * @internal
 */
export async function hotReplaceZone(
  next: ZoneDefinition<unknown>,
  prev?: ZoneDefinition<unknown>,
): Promise<GwenHotReport> {
  let count = 0;
  // Before any engine: a zone no streamer lists yet is replaced too.
  if (__GWEN_DEV__) {
    savedZones.set(next.zoneName, next);
    if (prev !== undefined && prev.zoneName === next.zoneName) linkZone(prev, next);
  }
  for (const engine of new Set(Array.from(liveStreamers, (streamer) => streamer.engine))) {
    if (!(await settle(engine))) continue;
    if (__GWEN_DEV__) saveBuild(engine, `zone:${next.zoneName}`);
    for (const streamer of Array.from(liveStreamers)) {
      if (streamer.engine === engine && streamer.swap(next, prev !== undefined)) count += 1;
    }
  }
  return { status: "applied", kind: "zone", name: next.zoneName, count };
}
