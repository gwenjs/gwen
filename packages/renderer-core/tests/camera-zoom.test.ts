/**
 * @file The zoom of an orthographic camera is drawn between its last two fixed steps, with the
 * factor of the pose and by the size of the view: a world point held during a zoom stays put.
 */
import { afterEach, describe, expect, it } from "vitest";
import { bareEngine, disposeRigs, poseOf, stateOf, type Step } from "./helpers/camera-rig.js";
import {
  disposeZoomRigs,
  HEIGHT,
  makeZoomRig,
  rounded,
  screenOf,
  WIDTH,
  widthOf,
  zoomHalfWay,
  type ZoomFrame,
  type ZoomPath,
  type ZoomRig,
} from "./helpers/camera-zoom-rig.js";

afterEach(async () => {
  await disposeZoomRigs();
  await disposeRigs();
});

const RATES = [60, 120, 144] as const;

/** `path` drawn for `steps` fixed steps at `hz`. */
async function drawn(path: ZoomPath, steps: number, hz: number): Promise<ZoomRig> {
  const rig = await makeZoomRig(path);
  await rig.run((hz / 60) * steps, hz);
  return rig;
}

/** The furthest the world point `x`, `y` is drawn from `sx`, `sy`, in CSS pixels. */
function drift(frames: readonly ZoomFrame[], [x, y]: number[], [sx, sy]: number[]): number {
  return Math.max(
    ...frames.map((frame) => {
      const [px, py] = screenOf(frame, x ?? 0, y ?? 0);
      return Math.hypot(px - (sx ?? 0), py - (sy ?? 0));
    }),
  );
}

describe("camera zoom", () => {
  it("a held world edge stays on screen", async () => {
    // The camera holds the left edge of the world, x = 0, on the left of the view.
    const out = 1 / 1.15;
    for (const hz of RATES) {
      const rig = await drawn(
        (step) => (step < 3 ? { x: 400 } : { x: 400 / out, zoom: out }),
        8,
        hz,
      );
      expect(widthOf(rig.last()), `${hz} Hz`).toBeCloseTo(920, 2);
      expect(drift(rig.frames, [0, 0], [0, HEIGHT / 2]), `${hz} Hz`).toBeLessThan(0.01);
    }
  });

  it("a pointed point stays through zoom steps", async () => {
    // As a game zooms about its pointer: the camera of each step keeps the pointed point there.
    const pointer = [650, 150];
    const world = [250, -150];
    const path = (step: number): Step => {
      const zoom = 1.1 ** Math.min(Math.max(step - 2, 0), 6);
      return { x: 250 - 250 / zoom, y: -150 + 150 / zoom, zoom };
    };
    for (const hz of RATES) {
      const rig = await drawn(path, 12, hz);
      expect(widthOf(rig.last()), `${hz} Hz`).toBeCloseTo(WIDTH / 1.1 ** 6, 2);
      expect(drift(rig.frames, world, pointer), `${hz} Hz`).toBeLessThan(0.01);
    }
  });

  it("a zoom alone is even", async () => {
    const path = (step: number): Step => ({ zoom: 1.15 ** -Math.min(Math.max(step - 2, 0), 8) });
    for (const hz of RATES) {
      const rig = await drawn(path, 14, hz);
      const widths = rig.frames.map(widthOf);
      const moves = widths.slice(1).map((width, i) => Math.abs(Math.log(width / (widths[i] ?? 0))));
      const first = moves.findIndex((move) => move > 1e-6);
      const last = moves.reduce((at, move, i) => (move > 1e-6 ? i : at), 0);
      // The first and last changing frames are only partly inside the zoom.
      const inside = moves.slice(first + 1, last);
      expect(inside.length, `${hz} Hz`).toBeGreaterThanOrEqual(6);
      expect(Math.max(...inside), `${hz} Hz`).toBeLessThanOrEqual(1.1 * Math.min(...inside));
    }
  });

  it("zoom is linear in one over zoom", async () => {
    for (const [from, to] of [
      [2, 1],
      [1, 2],
    ] as const) {
      const frame = (await zoomHalfWay({ zoom: from }, { zoom: to })).last();
      expect(rounded(frame.pose), `${from} to ${to}`).toEqual([0, 0, 0, 0, 0, 0, 1.3333]);
      expect(widthOf(frame), `${from} to ${to}`).toBeCloseTo(600, 2);
    }
  });

  it("nothing to blend gives the state zoom", async () => {
    // The same zoom on both steps, while x moves: bit for bit.
    const same = await drawn((step) => ({ x: 10 * step, zoom: 0.7 }), 5, 144);
    expect(same.frames.map((frame) => frame.pose?.[6])).toEqual(same.frames.map(() => 0.7));

    // Outside a render, after a render that blended.
    const blended = await zoomHalfWay({ zoom: 1 }, { zoom: 2 });
    const camera = blended.engine.inject("cameraManager").get("main");
    expect(camera && poseOf(blended.engine, camera)?.[6]).toBe(2);

    // No fixed step.
    const variable = await makeZoomRig((step) => ({ zoom: 1 + step }), { physicsHz: 0 });
    await variable.run(3, 60);
    expect(variable.last().pose?.[6]).toBe(3);
    expect(widthOf(variable.last())).toBeCloseTo(WIDTH / 3, 2);

    // No camera store.
    expect(poseOf(await bareEngine(), stateOf({ zoom: 0.3 }))?.[6]).toBe(0.3);
  });

  it("zoom zero or less is not blended", async () => {
    const cases = [
      [0, 2],
      [2, 0],
      [-1, 2],
      [2, -1],
      [0, 0],
    ] as const;
    const seen: unknown[] = [];
    for (const [from, to] of cases) {
      const { pose, projection } = (await zoomHalfWay({ zoom: from }, { zoom: to })).last();
      seen.push([pose?.[6], [...(pose ?? []), ...projection].some(Number.isNaN)]);
    }
    expect(seen).toEqual(cases.map(([, to]) => [to, false]));
  });

  it("a cut takes the new zoom", async () => {
    const jump = (await zoomHalfWay({ zoom: 1 }, { x: 1000, zoom: 2 })).last();
    const switched = (await zoomHalfWay({ zoom: 1 }, { x: 10, zoom: 2 }, { switchAt: 1 })).last();
    // A camera that comes back after a step without it is a new one.
    const back = await makeZoomRig((step) => (step === 1 ? undefined : { zoom: 1 + step / 2 }));
    await back.run(2, 60);
    await back.run(1, 40);

    for (const [name, frame, x] of [
      ["jump", jump, 1000],
      ["switch", switched, 10],
      ["new camera", back.last(), 0],
    ] as const) {
      expect(rounded(frame.pose), name).toEqual([x, 0, 0, 0, 0, 0, 2]);
      expect(widthOf(frame), name).toBeCloseTo(400, 2);
    }
  });

  it("perspective draws zoom one", async () => {
    const lens: Step = { perspective: true };
    const blended = (await zoomHalfWay(lens, { ...lens, x: 10 })).last();
    const state = await makeZoomRig(() => lens, { physicsHz: 0 });
    await state.run(1, 60);
    expect(rounded(blended.pose)).toEqual([5, 0, 0, 0, 0, 0, 1]);
    expect(blended.projection).toEqual(state.last().projection);
    expect(state.last().pose?.[6]).toBe(1);

    // A perspective step has no zoom to blend with, in either direction.
    const toOrtho = (await zoomHalfWay(lens, { zoom: 2 })).last();
    const toLens = (await zoomHalfWay({ zoom: 2 }, lens)).last();
    expect([toOrtho.pose?.[6], toLens.pose?.[6]]).toEqual([2, 1]);
  });

  it("pixelPerfect never rounds the zoom", async () => {
    const frame = (
      await zoomHalfWay(
        { x: 0.2, y: 0.2, zoom: 2, pixelPerfect: true },
        { x: 5.2, y: 7.2, zoom: 1, pixelPerfect: true },
      )
    ).last();
    expect(rounded(frame.pose)).toEqual([3, 4, 0, 0, 0, 0, 1.3333]);
    expect(widthOf(frame)).toBeCloseTo(600, 2);
  });
});
