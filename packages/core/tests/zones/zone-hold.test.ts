/** A simulation hold defers the zones: no load start, no setup, no chunk step, no teardown. */
import { afterEach, describe, expect, it } from "vitest";
import * as w from "./zone-world.js";
import { flags, start, statuses } from "./zone-pause-world.js";

afterEach(w.stopEngines);

/** Every zone built, `A` full, `F` torn down, `C` loaded once the holds are gone. */
const DONE =
  "active,active,unloaded,active | entities 23 | loads 1111 | setups 1111 | unloads 0010";
const FOCUS = () => ({ x: 0, y: 0 });

/**
 * Four zones: `A` spawns 20 rocks, two a frame; `B` waits on a gated `load`; `F` is loaded and
 * active; `C` is out of range. Four frames in, `A` still has rocks to spawn.
 */
async function world(pausable = true) {
  const gate = w.gate();
  const zones = await flags([
    { name: "A", rocks: 20 },
    { name: "B", rocks: 0, gate },
    { name: "F", rocks: 2 },
    { name: "C", rocks: 3 },
  ]);
  zones.near["C"] = false;
  const run = await start({
    zones: zones.zones,
    stream: { focus: FOCUS, loadDistance: 20, unloadDistance: 60, maxLoading: 3, chunkSize: 2 },
  });
  run.engine.time.pausable = pausable;
  await w.frames(run.engine, 8);
  const names = zones.names;
  const snap = () =>
    [
      statuses(run.current(), names),
      `entities ${w.entities(run.engine)}`,
      `loads ${names.map((name) => zones.loads[name]).join("")}`,
      `setups ${names.map((name) => zones.setups[name]).join("")}`,
      `unloads ${names.map((name) => zones.unloads[name]).join("")}`,
    ].join(" | ");
  /** The tick that brings `C` in range and sends `F` out of range, with the load of `B` ended. */
  const move = async () => {
    gate.open();
    await w.tick();
    zones.near["C"] = true;
    zones.near["F"] = false;
  };
  return { ...run, zones, snap, move, gate };
}

describe("zone hold", () => {
  // Contract test: zone hold > a hold defers load start, setup, chunk steps and teardown
  it("a hold defers load start, setup, chunk steps and teardown", async () => {
    const { engine, snap, move } = await world();
    const before = snap();
    const release = engine.time.holdSimulation("game");
    await move();
    await w.frames(engine, 10);
    const held = snap();
    release();
    expect([before, held]).toEqual([
      "spawning,loading,active,unloaded | entities 14 | loads 1110 | setups 1010 | unloads 0000",
      "spawning,loading,active,unloaded | entities 14 | loads 1110 | setups 1010 | unloads 0000",
    ]);
  });

  // Contract test: zone hold > the release runs the deferred work, after the last of two holds
  it("the release runs the deferred work, after the last of two holds", async () => {
    const { engine, snap, move } = await world();
    const first = engine.time.holdSimulation("game");
    const second = engine.time.holdSimulation("menu");
    await move();
    await w.frames(engine, 4);
    const held = snap();
    first();
    first(); // the same release twice frees one hold only
    await w.frames(engine, 4);
    const oneLeft = snap();
    second();
    await w.frames(engine, 14);
    const released = snap();
    const quick = await world(); // a hold taken and released in one frame defers nothing
    quick.engine.time.holdSimulation("game")();
    await quick.move();
    await w.frames(quick.engine, 14);
    const instant = quick.snap();
    const fixed = await world(false); // a non pausable engine streams on under a hold
    fixed.engine.time.holdSimulation("game");
    await fixed.move();
    await w.frames(fixed.engine, 14);
    const streamed = fixed.snap();
    expect([held, oneLeft, released, instant, streamed]).toEqual([
      "spawning,loading,active,unloaded | entities 14 | loads 1110 | setups 1010 | unloads 0000",
      "spawning,loading,active,unloaded | entities 14 | loads 1110 | setups 1010 | unloads 0000",
      DONE,
      DONE,
      DONE,
    ]);
  });
});
