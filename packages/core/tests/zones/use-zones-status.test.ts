/** What a streamer tells and owns: `zone:status`, a listener that rejects, zone scopes, `loaded`. */
import type { GwenZoneEvent } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";
import { GwenScope } from "../../src/context/scope.js";
import * as w from "./zone-world.js";

afterEach(w.stopEngines);
const show = (events: GwenZoneEvent[]): string =>
  events.map((e) => `${e.scene}:${e.zone}:${e.previous}>${e.status}`).join(" ");

describe("useZones status and scopes", () => {
  it("status events per load include spawning", async () => {
    const { engine, world, streamer, errors } = await w.launch(2, 1);
    await w.frames(engine, 3); // no listener yet: nothing throws, nothing reaches the error bus
    const silent = `${streamer.loaded.join()}/${errors.length}`;
    const events: GwenZoneEvent[] = [];
    const unhook = engine.hooks.hook("zone:status", (event) => void events.push(event));
    world.focus.x = 190; // zone 0 is 90 away: it unloads; zone 1 is under the focus: it loads
    await w.frames(engine, 3);
    const moved = show(events);
    unhook(); // removed: the zones change, nothing reaches the listener
    world.focus.x = 20;
    await w.frames(engine, 3);
    const removed = `${events.length}/${streamer.loaded.join()}`;
    const heard: GwenZoneEvent[] = []; // a listener hears the zones go with the scene, then nothing
    engine.hooks.hook("zone:status", (event) => void heard.push(event));
    await w.navigatorOf(engine).replace("Away");
    await w.frames(engine, 3);
    expect([silent, moved, removed, show(heard), errors.length].join(" | ")).toBe(
      "Z0/0 | World:Z0:active>unloaded World:Z1:unloaded>loading World:Z1:loading>spawning " +
        "World:Z1:spawning>active | 4/Z0 | World:Z0:active>unloaded | 0",
    );
  });

  it("rejecting listener gives three hook failures", async () => {
    const { engine, streamer, errors } = await w.launch(1, 1);
    engine.hooks.hook("zone:status", async () => {
      await Promise.resolve();
      throw new Error("listener failed");
    });
    await w.frames(engine, 3);
    const seen = errors.map((event) => `${event.code}@${event.source}`).join();
    expect(`${seen} ${streamer.loaded.join()} ${streamer.status("Z0")}`).toBe(
      Array(3).fill("CORE:ZONE_HOOK_FAILED@zone:Z0").join() + " Z0 active",
    );
  });

  it("a loaded zone is a child scope of type zone", async () => {
    const seen: { scene?: GwenScope | undefined; zone?: GwenScope | undefined; disposed: number } =
      { disposed: 0 };
    const { engine, world } = await w.launch(1, 1, {
      before: () => void (seen.scene = GwenScope.current() ?? undefined),
      extra: () => {
        seen.zone = GwenScope.current() ?? undefined;
        seen.zone?.onCleanup(() => void (seen.disposed += 1));
      },
    });
    await w.frames(engine, 3);
    const { type, name } = seen.zone?.meta ?? {};
    const during = [type, name, seen.zone?.parent === seen.scene, seen.disposed].join();
    world.focus.x = 5000;
    await w.frames(engine, 3);
    expect(`${during} ${seen.disposed}`).toBe("zone,zone:Z0,true,0 1");
  });

  it("an unchanged frame keeps the same loaded array", async () => {
    const { engine, world, streamer } = await w.launch(2, 1);
    await w.frames(engine, 3);
    const before = streamer.loaded;
    await w.frames(engine, 3);
    const same = streamer.loaded === before;
    world.focus.x = 190;
    await w.frames(engine, 3);
    const changed = streamer.loaded !== before;
    expect(`${same} ${before.join()} ${changed} ${streamer.loaded.join()}`).toBe("true Z0 true Z1");
  });
});
