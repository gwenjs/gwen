/**
 * What a streamer tells and owns: the `zone:status` event of every change, the error of a listener
 * that rejects, the child scope of a loaded zone, and a `loaded` that is the same array while
 * nothing changes. Real engines, the public API only.
 */
import type { GwenErrorPayload, GwenZoneEvent } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import { startScenes } from "../../src/bootstrap.js";
import { GwenScope } from "../../src/context/scope.js";
import {
  boot,
  frames,
  manifestOf,
  navigatorOf,
  stopEngines,
  streamerOf,
  worldScene,
  row,
} from "./zone-world.js";
import type { Streamer } from "./zone-world.js";
import { defineScene } from "../../src/scene-entry.js";

afterEach(stopEngines);

describe("useZones status and scopes", () => {
  it("zone:status gives one ordered event per change", async () => {
    const engine = await boot();
    const world = await row(2, 1);
    const [z0, z1] = world.names;
    const errors: GwenErrorPayload[] = [];
    engine.errors.on((event) => void errors.push(event));
    const out: { streamer?: Streamer } = {};
    const World = await worldScene("World", world, out);
    const Away = defineScene("Away", () => {});
    await world.install(engine);
    await startScenes(engine, manifestOf(World, Away), "World");

    // No listener yet: the zone loads, nothing throws, nothing reaches the error bus.
    await frames(engine, 3);
    const silent = { loaded: streamerOf(out).loaded, errors: errors.length };

    const events: GwenZoneEvent[] = [];
    const unhook = engine.hooks.hook("zone:status", (event) => void events.push(event));
    world.focus.x = 190; // zone 0 is 90 away: unloads; zone 1 is under the focus: loads
    await frames(engine, 3);
    const moved = [...events];

    // The listener is removed: the zones change, nothing reaches it any more.
    unhook();
    world.focus.x = 20; // zone 1 is 80 away: it unloads, zone 0 loads
    await frames(engine, 3);
    const afterRemoval = { count: events.length, loaded: streamerOf(out).loaded };

    // A listener on the scene that leaves hears the zones unload, and nothing after.
    const heard: GwenZoneEvent[] = [];
    engine.hooks.hook("zone:status", (event) => void heard.push(event));
    await navigatorOf(engine).replace("Away");
    await frames(engine, 3);

    expect({ silent, moved, afterRemoval, heard, errors: errors.length }).toEqual({
      silent: { loaded: [z0], errors: 0 },
      moved: [
        { scene: "World", zone: z0, status: "unloaded", previous: "active" },
        { scene: "World", zone: z1, status: "loading", previous: "unloaded" },
        { scene: "World", zone: z1, status: "active", previous: "loading" },
      ],
      afterRemoval: { count: 3, loaded: [z0] },
      heard: [{ scene: "World", zone: z0, status: "unloaded", previous: "active" }],
      errors: 0,
    });
  });

  it("a rejecting zone:status listener gives ZONE_HOOK_FAILED", async () => {
    const engine = await boot();
    const world = await row(1, 1);
    const [z0] = world.names;
    const errors: GwenErrorPayload[] = [];
    engine.errors.on((event) => void errors.push(event));
    engine.hooks.hook("zone:status", async () => {
      await Promise.resolve();
      throw new Error("listener failed");
    });
    const out: { streamer?: Streamer } = {};
    const World = await worldScene("World", world, out);
    await world.install(engine);
    await startScenes(engine, manifestOf(World), "World");
    await frames(engine, 3);
    expect({
      errors: errors.map((event) => [event.code, event.source]),
      loaded: streamerOf(out).loaded,
      status: streamerOf(out).status(z0 ?? ""),
    }).toEqual({
      errors: [
        ["CORE:ZONE_HOOK_FAILED", `zone:${z0}`],
        ["CORE:ZONE_HOOK_FAILED", `zone:${z0}`],
      ],
      loaded: [z0],
      status: "active",
    });
  });

  it("a loaded zone is a child scope of type zone", async () => {
    const engine = await boot();
    const seen: { scene?: GwenScope; zone?: GwenScope; disposed: number } = { disposed: 0 };
    const world = await row(1, 1, () => {
      const scope = GwenScope.current();
      if (scope === null) return;
      seen.zone = scope;
      scope.onCleanup(() => void (seen.disposed += 1));
    });
    const out: { streamer?: Streamer } = {};
    const World = await worldScene("World", world, out, {}, () => {
      const scope = GwenScope.current();
      if (scope !== null) seen.scene = scope;
    });
    await world.install(engine);
    await startScenes(engine, manifestOf(World), "World");
    await frames(engine, 3);
    const during = {
      type: seen.zone?.meta.type,
      name: seen.zone?.meta.name,
      child: seen.zone?.parent === seen.scene && seen.scene !== undefined,
      disposed: seen.disposed,
    };
    world.focus.x = 5000;
    await frames(engine, 3);
    expect({ during, after: seen.disposed }).toEqual({
      during: { type: "zone", name: `zone:${world.names[0]}`, child: true, disposed: 0 },
      after: 1,
    });
  });

  it("an unchanged frame keeps the same loaded array", async () => {
    const engine = await boot();
    const world = await row(2, 1);
    const out: { streamer?: Streamer } = {};
    const World = await worldScene("World", world, out);
    await world.install(engine);
    await startScenes(engine, manifestOf(World), "World");
    await frames(engine, 3);
    const before = streamerOf(out).loaded;
    await frames(engine, 3);
    const same = streamerOf(out).loaded === before;
    world.focus.x = 190;
    await frames(engine, 3);
    const after = streamerOf(out).loaded;
    expect({ same, kept: before, changed: after !== before, after }).toEqual({
      same: true,
      kept: [world.names[0]],
      changed: true,
      after: [world.names[1]],
    });
  });
});
