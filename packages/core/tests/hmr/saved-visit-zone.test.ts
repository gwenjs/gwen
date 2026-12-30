/** Dev only: a saved zone keeps its new code at each later visit (#2300). */
import { afterEach, describe, expect, it } from "vitest";

import * as bootstrap from "../../src/bootstrap.js";
import { hotReplaceZone } from "../../src/hmr-entry.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { defineZone, useZones, type ZoneDefinition } from "../../src/zone-entry.js";
import {
  boot,
  frames,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "../scene/support/scene-nav-harness.js";

/** The tag of each zone setup, in order. */
const setups: string[] = [];

afterEach(async () => {
  setups.length = 0;
  await stopEngines();
});

/** The zone as one version of one file defines it. */
const zoneOf = (tag: string, name = "a") =>
  defineZone(name, {
    area: { x: 0, y: 0, width: 100, height: 100 },
    setup: () => void setups.push(tag),
  });

/** A scene that streams `zone`, the focus on it. */
const worldOf = (name: string, zone: ZoneDefinition<unknown>) =>
  defineScene(name, () => {
    useZones([zone], { focus: () => ({ x: 50, y: 50 }), loadDistance: 20 });
  });

/** What the setups ran since the last read. */
const ran = (): string[] => setups.splice(0);

/** An engine on `Menu` with `scenes` registered. */
async function game(...scenes: SceneFactory[]) {
  const engine: GwenEngine = await boot();
  await bootstrap.startScenes(engine, manifestOf(...scenes, ...plainScenes("Menu")), "Menu");
  const nav = navigatorOf(engine);
  /** Enter `name` and let its zones load. */
  const enter = async (name: string): Promise<string[]> => {
    await nav.replace(name);
    await frames(engine, 4);
    return ran();
  };
  /** Leave for `Menu`, then enter `name`. */
  const visit = async (name: string): Promise<string[]> => {
    await nav.replace("Menu");
    ran();
    return enter(name);
  };
  return { engine, nav, enter, visit };
}

describe.runIf(__GWEN_DEV__)("a saved zone runs its new code", () => {
  it("live, three saves", async () => {
    const Old = zoneOf("v0");
    const { engine, enter, visit } = await game(worldOf("World", Old));
    await enter("World");

    let current = Old;
    const seen: unknown[] = [];
    for (const tag of ["v1", "v2", "v3"]) {
      const next = zoneOf(tag);
      const report = await hotReplaceZone(next, current);
      current = next;
      await frames(engine, 4);
      seen.push({ report, live: ran(), again: await visit("World") });
    }

    const applied = { status: "applied", kind: "zone", name: "a", count: 1 };
    expect(seen).toEqual(
      ["v1", "v2", "v3"].map((tag) => ({ report: applied, live: [tag], again: [tag] })),
    );
  });

  it("left or unvisited, 2 saves", async () => {
    const Left = zoneOf("left:v0");
    const LeftV1 = zoneOf("left:v1");
    const Unseen = zoneOf("unseen:v0", "b");
    const UnseenV1 = zoneOf("unseen:v1", "b");
    const { nav, enter, visit } = await game(worldOf("World", Left), worldOf("Cave", Unseen));
    await enter("World");
    await nav.replace("Menu");

    await hotReplaceZone(LeftV1, Left);
    await hotReplaceZone(zoneOf("left:v2"), LeftV1);
    await hotReplaceZone(UnseenV1, Unseen);
    await hotReplaceZone(zoneOf("unseen:v2", "b"), UnseenV1);

    expect({ left: await visit("World"), unseen: await visit("Cave") }).toEqual({
      left: ["left:v2"],
      unseen: ["unseen:v2"],
    });
  });

  it("two engines", async () => {
    const Old = zoneOf("old");
    const World = worldOf("World", Old);
    const live = await game(World);
    const left = await game(World);
    await live.enter("World");
    await left.enter("World");
    await left.nav.replace("Menu");
    ran();

    const report = await hotReplaceZone(zoneOf("new"), Old);
    await frames(live.engine, 4);

    expect({ report, live: ran(), left: await left.visit("World") }).toEqual({
      report: { status: "applied", kind: "zone", name: "a", count: 1 },
      live: ["new"],
      left: ["new"],
    });
  });

  it("other file stays", async () => {
    const First = zoneOf("file1");
    const Saved = zoneOf("file1:saved");
    const Second = zoneOf("file2");
    const { engine, enter, visit } = await game(worldOf("World", First), worldOf("Other", Second));
    await enter("Other");

    // The other file holds a zone of the same name, loaded now.
    const report = await hotReplaceZone(Saved, First);
    await frames(engine, 4);

    expect({
      report,
      atSave: ran(),
      other: await visit("Other"),
      own: await visit("World"),
    }).toEqual({
      report: { status: "applied", kind: "zone", name: "a", count: 0 },
      atSave: [],
      other: ["file2"],
      own: ["file1:saved"],
    });
  });
});
