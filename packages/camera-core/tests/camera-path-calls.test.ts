/** @file `onWaypoint` and `onComplete`: once per waypoint reached, after the cameras are pushed. */

import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "#gwen/core";
import { Camera, CameraPath } from "../src/components.js";
import {
  clearCameraPath,
  getCameraPath,
  setCameraFollow,
  setCameraViewport,
} from "../src/engine-verbs.js";
import type { CameraPathData, PathOpts } from "../src/types.js";
import { addCamera, closeEngines, makeEngine } from "./helpers/camera-harness.js";
import { STEP, cameraOf, play, start, steps, to } from "./helpers/camera-path.js";
import { makeTargets } from "./helpers/follow-target.js";

afterEach(closeEngines);

/** A waypoint of one step. */
const hop = (x: number) => to(x, { duration: STEP });

/** Records each call in `calls`, then runs `then` for it. */
function record(calls: string[], then: (call: string) => void = () => {}): PathOpts {
  const note = (call: string): void => {
    calls.push(call);
    then(call);
  };
  return { onWaypoint: (index) => note(`${index}`), onComplete: () => note("done") };
}

/** `act` on the first call named `on`, and never again. */
function once(on: string, act: () => void): (call: string) => void {
  let done = false;
  return (call) => {
    if (done || call !== on) return;
    done = true;
    act();
  };
}

describe("CameraSystem — the calls of a path", () => {
  it("each waypoint is told in order", async () => {
    const engine = await makeEngine();
    const straight: string[] = [];
    const lap: string[] = [];
    const solo: string[] = [];
    const three = [hop(1), hop(2), hop(3)];
    play(engine, addCamera(engine), three, record(straight));
    play(engine, addCamera(engine), three, { ...record(lap), loop: true });
    play(engine, addCamera(engine), [hop(1)], { ...record(solo), loop: true });

    await steps(engine, 6);

    expect({ straight, lap, solo }).toEqual({
      straight: ["0", "1", "2", "done"],
      lap: ["0", "1", "2", "0", "1", "2"],
      solo: ["0", "0", "0", "0", "0", "0"],
    });
  });

  it("the ticket scenario", async () => {
    const engine = await makeEngine();
    const calls: string[] = [];
    const id = addCamera(engine);
    play(engine, id, [to(64), to(128, { zoom: 2, easing: "easeInCubic" })], record(calls));

    await steps(engine, 6);

    const { x, zoom } = cameraOf(engine, id);
    expect({ x, zoom, calls }).toEqual({ x: 72, zoom: 1.125, calls: ["0"] });
  });

  it("calls come after the push", async () => {
    const engine = await makeEngine();
    engine.inject("viewportManager").set("minimap", { x: 0, y: 0, width: 1, height: 1 });
    const seen: string[] = [];
    const main = addCamera(engine);
    const small = addCamera(engine);
    setCameraViewport(engine, small, "minimap");
    const pushed = (viewport: string) =>
      engine.inject("cameraManager").get(viewport)?.worldTransform.position.x;
    engine.hooks.hook("camera:activate", ({ viewportId }) => {
      seen.push(`camera:activate ${viewportId}`);
    });
    play(
      engine,
      main,
      [hop(64), hop(128)],
      record([], (call) => {
        const data = getCameraPath(engine, main) !== undefined;
        const component = engine.hasComponent(main, CameraPath);
        seen.push(`${call}: ${pushed("main")} ${pushed("minimap")} ${data} ${component}`);
      }),
    );
    play(engine, small, [to(128)]);

    await steps(engine, 2);

    expect(seen).toEqual([
      "0: 64 32 true true",
      "camera:activate main",
      "camera:activate minimap",
      "1: 128 64 true true",
      "done: 128 64 false false",
    ]);
  });

  it("a call that moves the camera shows no place in between", async () => {
    const engine = await makeEngine();
    engine.inject("viewportManager").set("minimap", { x: 0, y: 0, width: 1, height: 1 });
    const restarted = addCamera(engine);
    const placed = addCamera(engine);
    setCameraViewport(engine, placed, "minimap");
    const short = to(64, { duration: 2 * STEP });
    play(engine, restarted, [short], {
      onComplete: () => void play(engine, restarted, [to(128)]),
    });
    play(engine, placed, [short], {
      // What `setPosition` writes.
      onComplete: () => engine.addComponent(placed, Camera, { x: 500, y: 300, noPlace: 0 }),
    });
    const shown = (viewport: string) => {
      const place = engine.inject("cameraManager").get(viewport)?.worldTransform.position;
      return [place?.x, place?.y];
    };
    const seen: Record<"restarted" | "placed", unknown[]> = { restarted: [], placed: [] };

    for (let step = 0; step < 4; step += 1) {
      await steps(engine, 1);
      seen.restarted.push(shown("main"));
      seen.placed.push(shown("minimap"));
    }

    // Step 2 ends the path on the last waypoint. Step 3 shows what the call asked for.
    expect(seen).toEqual({
      restarted: [
        [32, 0],
        [64, 0],
        [80, 0],
        [96, 0],
      ],
      placed: [
        [32, 0],
        [64, 0],
        [500, 300],
        [500, 300],
      ],
    });
  });

  it("a throwing call runs once", async () => {
    const errors: string[] = [];
    const note = (error: unknown): void => {
      errors.push(error instanceof Error ? error.message : String(error));
    };
    const engine = await makeEngine({ onError: note });
    engine.errors.on((event) => {
      note(event.error);
    });
    const calls: string[] = [];
    const throwing = (tag: string, on: readonly string[]) =>
      record([], (call) => {
        calls.push(`${tag} ${call}`);
        if (on.includes(call)) throw new Error(`${tag} ${call}`);
      });
    const a = addCamera(engine);
    const b = addCamera(engine);
    const c = addCamera(engine);
    play(engine, a, [hop(1), hop(2)], throwing("a", ["0", "1"]));
    const fails = (): void => {
      calls.push("b done");
      throw new Error("b done");
    };
    play(engine, b, [hop(1)], { onComplete: fails });
    play(engine, c, [hop(1), hop(2)], throwing("c", []));

    await steps(engine, 4);

    expect(calls).toEqual(["a 0", "b done", "c 0", "a 1", "a done", "c 1", "c done"]);
    expect(errors.sort()).toEqual(["a 0", "a 1", "b done"]);
    for (const id of [a, b]) {
      expect(getCameraPath(engine, id)).toBeUndefined();
      expect(engine.hasComponent(id, CameraPath)).toBe(false);
    }
  });

  it("a path started in a call plays", async () => {
    const engine = await makeEngine();
    const calls: Record<string, string[]> = {};
    const cameras: EntityId[] = [];
    /** A camera whose first call named `on` runs `act`. */
    const camera = (
      name: string,
      waypoints: number[],
      on: string,
      act: (id: EntityId, data: CameraPathData) => void,
    ): void => {
      const id = addCamera(engine);
      cameras.push(id);
      const list: string[] = [];
      calls[name] = list;
      const data: CameraPathData = play(
        engine,
        id,
        waypoints.map((x) => to(x)),
        record(
          list,
          once(on, () => act(id, data)),
        ),
      );
    };
    /** Another path, which adds its calls to the list of `name`. */
    const another = (name: string) => (id: EntityId) => {
      play(
        engine,
        id,
        [to(192)],
        record([], (call) => calls[name]?.push(`new ${call}`)),
      );
    };
    const again = (id: EntityId, data: CameraPathData): void => {
      engine.addComponent(id, Camera, { x: 0 });
      start(engine, id, data);
    };
    camera("complete", [64], "done", another("complete"));
    camera("middle", [64, 128], "0", another("middle"));
    camera("last", [64], "0", another("last"));
    camera("stop", [64, 128], "0", (id) => {
      clearCameraPath(engine, id);
      engine.removeComponent(id, CameraPath);
      another("stop")(id);
    });
    camera("same", [64], "0", again);
    camera("sameDone", [64], "done", again);

    await steps(engine, 5);
    const places = cameras.map((id) => [
      cameraOf(engine, id).x,
      engine.getComponent(id, CameraPath)?.index,
      engine.getComponent(id, CameraPath)?.progress,
    ]);

    // The new path starts where the camera is, at 64; the same one from 0, back to 64.
    expect(places).toEqual([
      [96, 0, 0.25],
      [96, 0, 0.25],
      [96, 0, 0.25],
      [96, 0, 0.25],
      [16, 0, 0.25],
      [16, 0, 0.25],
    ]);
    await steps(engine, 4);
    expect(calls).toEqual({
      complete: ["0", "done", "new 0", "new done"],
      middle: ["0", "new 0", "new done"],
      last: ["0", "new 0", "new done"],
      stop: ["0", "new 0", "new done"],
      same: ["0", "0", "done"],
      sameDone: ["0", "done", "0", "done"],
    });
  });

  it("a stopped path calls no more", async () => {
    const engine = await makeEngine();
    const target = (await makeTargets(engine)).spawn(500);
    const calls: Record<string, string[]> = {};
    /** A camera on a path of `length` hops, whose call "0" runs `act`. */
    const camera = (name: string, length: number, act?: (id: EntityId) => void) => {
      const id = addCamera(engine);
      const list: string[] = [];
      calls[name] = list;
      const data = play(
        engine,
        id,
        [hop(64), hop(128)].slice(0, length),
        record(
          list,
          once("0", () => act?.(id)),
        ),
      );
      return { id, data };
    };
    const stops = {
      clear: (id: EntityId) => clearCameraPath(engine, id),
      remove: (id: EntityId) => engine.removeComponent(id, CameraPath),
      destroy: (id: EntityId) => engine.destroyEntity(id),
      follow: (id: EntityId) => setCameraFollow(engine, id, target),
    };
    for (const [name, stop] of Object.entries(stops)) {
      camera(`middle ${name}`, 2, stop);
      camera(`last ${name}`, 1, stop);
    }
    // A call stops or replaces the path of a camera that the same step reached after it.
    camera("stops another", 2, () => clearCameraPath(engine, stopped.id));
    const stopped = camera("stopped", 2);
    camera("replaces another", 2, () => {
      play(
        engine,
        replaced.id,
        [hop(1)],
        record([], (call) => calls["replaced"]?.push(call)),
      );
    });
    const replaced = camera("replaced", 2);
    camera("sets another again", 2, () => start(engine, setAgain.id, setAgain.data));
    const setAgain = camera("set again", 2);

    await steps(engine, 5);

    const told = ["0", "1", "done"];
    expect(calls).toEqual({
      "middle clear": ["0"],
      "last clear": ["0"],
      "middle remove": ["0"],
      "last remove": ["0"],
      "middle destroy": ["0"],
      "last destroy": ["0"],
      "middle follow": ["0"],
      "last follow": ["0"],
      "stops another": told,
      stopped: [],
      "replaces another": told,
      // The calls of the new path only: one hop.
      replaced: ["0", "done"],
      "sets another again": told,
      // Set again before its first call was told: the calls of the new run only.
      "set again": told,
    });

    // A call of one camera starts a path on another, which plays its own values from its place.
    const caller = addCamera(engine);
    const other = addCamera(engine);
    engine.addComponent(other, Camera, { x: 1000, zoom: 3 });
    const startOther = once("0", () => void play(engine, other, [to(1064, { zoom: 5 })]));
    play(engine, caller, [hop(64), hop(128), to(192)], record([], startOther));

    await steps(engine, 3);

    const { x, zoom } = cameraOf(engine, other);
    expect({ x, zoom }).toEqual({ x: 1032, zoom: 4 });
  });
});
