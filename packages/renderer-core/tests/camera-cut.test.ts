/**
 * @file A jump or a switch of a camera cuts: it is drawn at its state, with no blend. A camera
 * with `pixelPerfect` is drawn at a whole x and y.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  disposeRigs,
  halfWay,
  makeRig,
  poseOf,
  stateOf,
  type Drawn,
  type Step,
} from "./helpers/camera-rig.js";

afterEach(async () => {
  vi.restoreAllMocks();
  await disposeRigs();
});

/** `[x, y, roll]`, rounded to 3 decimals. */
function seen(view: Drawn): number[] {
  return [view.x, view.y, view.roll].map((value) => Math.round(value * 1000) / 1000 + 0);
}

/** What is drawn half way between a camera at rest at the origin and `to`. */
async function drawnHalfWay(to: Step, from: Step = {}): Promise<number[]> {
  return seen((await halfWay(from, to)).last());
}

describe("camera cut", () => {
  it("a move of 1000 cuts at 60, 120, 144 Hz", async () => {
    for (const hz of [60, 120, 144]) {
      const rig = await makeRig((step) => (step < 3 ? {} : { x: 1000, roll: 1 }));
      await rig.run((hz / 60) * 8, hz);
      const drawn = rig.frames.flatMap(({ steps, views }) =>
        views.main === undefined ? [] : [{ steps, view: views.main }],
      );
      expect(drawn.some(({ steps }) => steps >= 4)).toBe(true);
      expect(
        drawn.map(({ view }) => seen(view)),
        `${hz} Hz`,
      ).toEqual(drawn.map(({ steps }) => (steps < 4 ? [0, 0, 0] : [1000, 0, 1])));
    }
  });

  it("over a quarter of the view cuts", async () => {
    // The view is 800 x 600: exactly a quarter is 200 on x and 150 on y.
    for (const sign of [1, -1]) {
      expect(await drawnHalfWay({ x: 200 * sign })).toEqual([100 * sign, 0, 0]);
      expect(await drawnHalfWay({ y: 150 * sign })).toEqual([0, 75 * sign, 0]);
      expect(await drawnHalfWay({ x: 201 * sign })).toEqual([201 * sign, 0, 0]);
      expect(await drawnHalfWay({ y: 151 * sign })).toEqual([0, 151 * sign, 0]);
    }

    // A camera of a viewport that is not registered has no view: reading it logs nothing.
    const warn = vi.spyOn(console, "warn");
    const rig = await makeRig((step) => ({ x: 1000 * step }));
    await rig.run(3, 60);
    expect(poseOf(rig.engine, stateOf({ x: 5 }, "ghost"))).toEqual([5, 0, 0, 0, 0, 0, 1]);
    expect(warn.mock.calls.filter((call) => String(call).includes("ghost"))).toEqual([]);
  });

  it("zoom moves the limit, never cuts", async () => {
    const at = { zoom: 2 };
    expect(await drawnHalfWay({ x: 100, zoom: 2 }, at)).toEqual([50, 0, 0]);
    expect(await drawnHalfWay({ y: 75, zoom: 2 }, at)).toEqual([0, 37.5, 0]);
    expect(await drawnHalfWay({ x: 101, zoom: 2 }, at)).toEqual([101, 0, 0]);
    expect(await drawnHalfWay({ y: 76, zoom: 2 }, at)).toEqual([0, 76, 0]);

    // The limit is the one of the zoom of the current step: 50 on x at zoom 4.
    expect(await drawnHalfWay({ x: 60, zoom: 4 })).toEqual([60, 0, 0]);
    // A change of zoom alone cuts nothing.
    expect(await drawnHalfWay({ x: 30, roll: 0.5, zoom: 4 })).toEqual([15, 0, 0.25]);
    // A zoom that is not positive gives no view size: nothing is cut.
    expect(await drawnHalfWay({ x: 1000, zoom: 0 })).toEqual([500, 0, 0]);
    expect(await drawnHalfWay({ x: 1000, zoom: -1 })).toEqual([500, 0, 0]);
  });

  it("small steps blend, the jump cuts", async () => {
    const rig = await makeRig((step) => ({ x: step < 5 ? 5 * step : 1000 + 5 * step }));
    await rig.run(15, 120);
    const drawn = rig.frames.flatMap((frame) => (frame.views.main ? [frame.views.main.x] : []));
    const expected = [0, 0, 0, 2.5, 5, 7.5, 10, 12.5, 15, 17.5, 1025, 1025, 1025, 1027.5];
    expect(drawn.map((x) => Math.round(x * 100) / 100)).toEqual(expected);
  });

  it("a jump cuts orthographic, never perspective", async () => {
    const jump = { x: 1000, roll: 1 };
    expect(await drawnHalfWay(jump)).toEqual([1000, 0, 1]);
    expect(await drawnHalfWay({ ...jump, perspective: true }, { perspective: true })).toEqual([
      500, 0, 0.5,
    ]);
  });

  it("a switch cuts its viewport only", async () => {
    const rig = await makeRig((step) => ({ x: 100 * step }), {
      viewports: ["left", "right"],
      size: { width: 1600, height: 600 },
      switchAt: { step: 2, viewportId: "left" },
    });
    await rig.run(3, 60);
    expect([rig.last("left").x, rig.last("right").x]).toEqual([200, 100]);
    await rig.run(1, 120);
    expect([rig.last("left").x, rig.last("right").x]).toEqual([200, 150]);
    // The step after the switch blends again, from the camera of the switch.
    await rig.run(1, 60);
    expect([rig.last("left").x, rig.last("right").x]).toEqual([250, 250]);
  });

  it("pixelPerfect draws whole x and y", async () => {
    const from = { x: 0.2, y: 0.2, z: 0.25 };
    const to = { x: 5.2, y: 7.2, z: 0.75, roll: 0.5 };
    const whole = (
      await halfWay({ ...from, pixelPerfect: true }, { ...to, pixelPerfect: true })
    ).last();
    expect([...seen(whole), whole.z]).toEqual([3, 4, 0.25, 0.5]);

    const plain = (await halfWay(from, to)).last();
    expect([...seen(plain), plain.z]).toEqual([2.7, 3.7, 0.25, 0.5]);

    const raw = await makeRig(() => ({ x: 10.7, y: 3.2, pixelPerfect: true }), { physicsHz: 0 });
    await raw.run(2, 60);
    expect(seen(raw.last())).toEqual([11, 3, 0]);
  });
});
