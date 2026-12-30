/** @file `AdjustedCamera.waypoint`: the waypoint that gave a camera its place in this pass. */

import { afterEach, describe, expect, it } from "vitest";
import type { EntityId, GwenEngine } from "#gwen/core";
import { CameraPath } from "../src/components.js";
import { addCameraAdjuster, setCameraClock, setCameraFollow } from "../src/index.js";
import type { CameraWaypoint } from "../src/types.js";
import { addCamera, closeEngines, makeEngine } from "./helpers/camera-harness.js";
import { STEP, play, start, steps, to } from "./helpers/camera-path.js";
import { makeTargets } from "./helpers/follow-target.js";
import * as place from "./helpers/place.js";
import { turn } from "./helpers/turn.js";

afterEach(async () => {
  await closeEngines();
  await place.closeGames();
});

/** A waypoint of one step. */
const hop = (x: number) => to(x, { duration: STEP });

/** What an adjuster was given for `id`, one entry for each call. */
function waypointsOf(engine: GwenEngine): (id: EntityId) => (CameraWaypoint | undefined)[] {
  const seen = new Map<EntityId, (CameraWaypoint | undefined)[]>();
  addCameraAdjuster(engine, "spy", (camera) => {
    const calls = seen.get(camera.cameraId) ?? [];
    seen.set(camera.cameraId, [...calls, camera.waypoint]);
  });
  return (id) => seen.get(id) ?? [];
}

describe("the waypoint of an adjusted camera", () => {
  it("ended waypoint given", async () => {
    const engine = await makeEngine();
    const id = addCamera(engine);
    const first = to(1, { duration: 2 * STEP });
    const second = to(2, { duration: 2 * STEP });
    const given = waypointsOf(engine);
    play(engine, id, [first, second]);

    await steps(engine, 4);

    expect(given(id)[0]).toBe(first);
    expect(given(id)[1]).toBe(first); // the step that ends it
    expect(given(id)[2]).toBe(second);
    expect(given(id)[3]).toBe(second);
  });

  it("end and loop", async () => {
    const engine = await makeEngine();
    const [a, b, c, d, e] = [hop(1), hop(2), hop(3), hop(4), hop(5)];
    const names = new Map([
      [a, "a"],
      [b, "b"],
      [c, "c"],
      [d, "d"],
      [e, "e"],
    ]);
    const given = waypointsOf(engine);
    const [straight, lap, solo] = [addCamera(engine), addCamera(engine), addCamera(engine)];
    play(engine, straight, [a, b]);
    play(engine, lap, [c, d], { loop: true });
    play(engine, solo, [e], { loop: true });

    await steps(engine, 4);

    const named = (id: EntityId) => given(id).map((wp) => wp && names.get(wp));
    expect({ straight: named(straight), lap: named(lap), solo: named(solo) }).toEqual({
      straight: ["a", "b", undefined, undefined],
      lap: ["c", "d", "c", "d"],
      solo: ["e", "e", "e", "e"],
    });
  });

  it("no path, no waypoint", async () => {
    const engine = await place.openGame();
    const targets = await makeTargets(engine);
    await engine.startExternal();
    const long = to(64, { duration: 1 });
    const first = place.addCamera(engine, { noPlace: 0 });
    const none = place.addCamera(engine, { noPlace: 0 });
    const last = place.addCamera(engine, { noPlace: 0 });
    const names = new Map([
      [first, "first"],
      [none, "none"],
      [last, "last"],
    ]);
    const calls: string[] = [];
    addCameraAdjuster(engine, "spy", ({ cameraId, waypoint }) => {
      const given = waypoint === long ? "long" : String(waypoint);
      calls.push(`${names.get(cameraId)} ${given}`);
    });
    const step = async (): Promise<string[]> => {
      await place.untilStep(engine);
      return calls.splice(0).slice(-3);
    };
    // One archetype, so one order: a camera with no path between two cameras with one.
    play(engine, first, [long]);
    engine.addComponent(none, CameraPath, { index: 0, progress: 0 });
    play(engine, last, [long]);
    expect(await step()).toEqual(["first long", "none undefined", "last long"]);

    setCameraFollow(engine, first, targets.spawn(0, 0));
    // With its follow, `first` is read in another order.
    expect((await step()).sort()).toEqual(["first undefined", "last long", "none undefined"]);
    start(engine, first, { waypoints: [long], opts: {}, elapsed: 0 }); // the follow wins
    expect(await step()).toContain("first undefined");

    // A newcomer with a path, pushed by a picture: no path plays there.
    const fresh = place.addCamera(engine, { noPlace: 0 }, "minimap");
    names.set(fresh, "fresh");
    play(engine, fresh, [long]);
    calls.length = 0;
    await place.show(engine, 1, 1 / 1000);
    expect(engine.frame.steps).toBe(0);
    expect(calls).toEqual(["fresh undefined"]);

    const stopped = await makeEngine();
    const held = addCamera(stopped);
    const real = addCamera(stopped);
    setCameraClock(stopped, real, "real");
    const given = waypointsOf(stopped);
    play(stopped, held, [long]);
    play(stopped, real, [long]);
    stopped.timeScale = 0;
    await steps(stopped, 1);
    stopped.timeScale = 1;
    await steps(stopped, 1);
    expect(given(held)).toEqual([undefined, long]);
    expect(given(real)).toEqual([long, long]); // its step has time
  });

  it("path calls change nothing", async () => {
    const engine = await makeEngine();
    const actor = await place.cameraActor(engine, { kind: "3d", noPlace: false });
    const [a, b, c, d, e, f, g, h, i] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(hop);
    const names = new Map([a, b, c, d, e, f, g, h, i].map((wp, at) => [wp, "abcdefghi"[at]]));
    const given = waypointsOf(engine);
    const spawn = () => actor._plugin.spawn({});
    const [replaced, turned, chained, ended] = [spawn(), spawn(), spawn(), spawn()];
    const replace = (id: EntityId, waypoints: (CameraWaypoint | undefined)[]) =>
      start(engine, id, { waypoints: waypoints.flatMap((wp) => wp ?? []), opts: {}, elapsed: 0 });
    const run = (
      id: EntityId,
      waypoints: (CameraWaypoint | undefined)[],
      opts: Parameters<typeof play>[3],
    ) =>
      play(
        engine,
        id,
        waypoints.flatMap((wp) => wp ?? []),
        opts,
      );

    run(replaced, [a, b], {
      onWaypoint: (index) => {
        if (index === 0) replace(replaced, [c, d]);
      },
    });
    run(turned, [e, f], { onWaypoint: () => turn(actor, turned, 0.5, 0.25, 0) });
    run(chained, [g], { onComplete: () => replace(chained, [h]) });
    run(ended, [i], { onComplete: () => turn(actor, ended, 0.5, 0.25, 0) });

    await steps(engine, 4);

    const named = (id: EntityId) => given(id).map((wp) => wp && names.get(wp));
    expect([named(replaced), named(turned), named(chained), named(ended)]).toEqual([
      ["a", "c", "d", undefined],
      ["e", "f", undefined, undefined],
      ["g", "h", undefined, undefined],
      ["i", undefined, undefined, undefined],
    ]);
  });
});
