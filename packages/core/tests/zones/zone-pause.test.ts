/** Zones follow the pause of their scene: a modal, a sleeping keepAlive world, a game hold. */
import { afterEach, describe, expect, it } from "vitest";
import { useEngine } from "../../src/engine/engine-local.js";
import { isEntityDormant } from "../../src/index.js";
import type { EntityId } from "../../src/index.js";
import { stubValue } from "../helpers/stub-component.js";
import * as w from "./zone-world.js";
import { flags, start, statuses } from "./zone-pause-world.js";

afterEach(w.stopEngines);

const FOCUS = () => ({ x: 0, y: 0 });
const Marker = stubValue("ZonePauseMarker");

describe("zone pause", () => {
  // Contract test: zone pause > a modal freezes the streamer and a game hold taken under it outlives the close
  it("a modal freezes the streamer and a game hold taken under it outlives the close", async () => {
    const assets = w.gate();
    const world = await flags([
      { name: "A", rocks: 9, bare: true },
      { name: "B", rocks: 9, gate: assets },
    ]);
    const { engine, navigator, current } = await start({
      zones: world.zones,
      stream: { focus: FOCUS, loadDistance: 200, unloadDistance: 300, maxLoading: 2, chunkSize: 2 },
    });
    const snap = () =>
      `${statuses(current(), world.names)} rocks ${w.entities(engine)} ticks ${world.ticks["A"]},${world.ticks["B"]}`;
    const noTicks = () => snap().replace(/ ticks .*/, "");
    const mid = "spawning,loading rocks 4";
    await w.frames(engine, 3);
    const before = snap();
    await navigator.push("Pause");
    assets.open(); // the load ends under the modal
    await w.tick();
    world.near["A"] = false; // out of range: a streamer that runs would unload both
    world.near["B"] = false;
    await w.frames(engine, 10);
    const under = snap();
    world.near["A"] = true;
    world.near["B"] = true;
    const release = engine.time.holdSimulation("game"); // taken under the modal
    await navigator.back();
    await w.frames(engine, 6);
    const heldAfterClose = noTicks();
    release();
    await navigator.push("Pause"); // closed, then reopened before any frame ran
    await w.frames(engine, 6);
    const reopened = noTicks();
    await navigator.back();
    await w.frames(engine, 12);
    const after = noTicks();
    expect([before, under, heldAfterClose, reopened, after]).toEqual([
      `${mid} ticks 3,0`,
      `${mid} ticks 3,0`,
      mid,
      mid,
      "active,active rocks 18",
    ]);
  });

  // Contract test: zone pause > a keepAlive world sleeps with its zones and wakes the same under a hold
  it("a keepAlive world sleeps with its zones and wakes the same under a hold", async () => {
    const ids: EntityId[] = [];
    const world = await flags([
      {
        name: "A",
        rocks: 3,
        bare: true,
        extra: () => {
          const engine = useEngine("test");
          const withRow = engine.createEntity();
          engine.addComponent(withRow, Marker, { value: 1 });
          ids.push(withRow, engine.createEntity());
        },
      },
      { name: "B", rocks: 3, bare: true },
      { name: "C", rocks: 3, bare: true },
    ]);
    world.near["C"] = false;
    const { engine, navigator, current } = await start({
      zones: world.zones,
      stream: { focus: FOCUS, loadDistance: 20, unloadDistance: 60 },
      scene: { keepAlive: true },
    });
    const snap = () =>
      [
        current().loaded.join(),
        `rocks ${w.entities(engine) - ids.length}`,
        `setups ${world.names.map((name) => world.setups[name]).join("")}`,
        `ids ${ids.join()}`,
        `dormant ${ids.map((id) => isEntityDormant(engine, id)).join()}`,
      ].join(" | ");
    const ticks = () => world.names.map((name) => world.ticks[name]).join();
    await w.frames(engine, 10);
    const awake = snap();
    await navigator.push("Dungeon");
    for (const name of world.names) world.near[name] = false; // the player walks far away
    await w.frames(engine, 10);
    const asleep = [snap(), ticks()];
    for (const name of ["A", "B"]) world.near[name] = true;
    await navigator.back();
    await w.frames(engine, 3);
    const back = [snap(), ticks()];
    await navigator.push("Dungeon"); // asleep again, then woken under a hold with the focus far
    for (const name of ["A", "B"]) world.near[name] = false;
    const release = engine.time.holdSimulation("game");
    await navigator.back();
    await w.frames(engine, 6);
    const underHold = snap();
    release();
    await w.frames(engine, 6);
    const released = current().loaded.join();
    const kept = "A,B | rocks 6 | setups 110 | ids 0,1";
    expect({ awake, asleep, back, underHold, released }).toEqual({
      awake: `${kept} | dormant false,false`,
      asleep: [`${kept} | dormant true,false`, "10,8,0"], // 0 tick while asleep, a component-less entity stays awake
      back: [`${kept} | dormant false,false`, "13,11,0"],
      underHold: `${kept} | dormant false,false`,
      released: "",
    });
  });
});
