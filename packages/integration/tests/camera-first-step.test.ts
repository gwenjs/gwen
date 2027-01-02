/**
 * @file A scene's camera answers in the first `onUpdate`. Real engine, real scenes, real actors,
 * `CameraSystem`, render host and screen plugin. Each read is held against what the same step
 * draws, read from the matrices of `writeCameraViews`.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as camera from "@gwenjs/camera-core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as renderer from "@gwenjs/renderer-core";
import type { RenderView } from "@gwenjs/renderer-core";
import type { EntityId } from "@gwenjs/schema";
import {
  defineActor,
  definePrefab,
  useActor,
  useEntityId,
  useTransform,
  useTransform3D,
} from "#gwen/actor";
import { defineScene, onEnter, onTransitionEnter, useSystem } from "#gwen/scene";
import { defineSystem, onUpdate } from "#gwen/system";
import { runScenes } from "./fixtures/scene-driver/index";

const DT = 1 / 60;
const NONE = "RENDERER:UNAVAILABLE_CAMERA";

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

interface Spec {
  readonly x?: number;
  readonly priority?: number;
  /** The x of a target made for this camera to follow. */
  readonly hero?: number;
  readonly lerp?: number;
  readonly maxX?: number;
  readonly noPlace?: boolean;
}

type Answer = number | typeof NONE;

async function open(mode: "2D" | "3D", physicsHz = 60) {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: 64,
    physicsHz,
    scenes: true,
  });
  opened.push(handle);
  const { engine } = handle;
  await engine.use(renderer.RenderHostPlugin());
  await engine.use(
    renderer.ScreenPlugin({
      sizeProvider: renderer.StaticSizeProvider({ width: 800, height: 600 }),
    }),
  );
  await engine.use(camera.CameraSystem());
  const flat = mode === "2D";
  const Eye = defineActor(
    `FirstEye${mode}`,
    flat ? camera.OrthographicCameraPrefab : camera.PerspectiveCameraPrefab,
    (spec: Spec) => {
      const priority = spec.priority ?? 0;
      if (flat) {
        const lens = camera.useCamera({ projection: "orthographic", priority });
        if (spec.x !== undefined) lens.setPosition(spec.x, 0);
      } else {
        const lens = camera.useCamera({ projection: "perspective", priority });
        if (spec.x !== undefined) lens.setPosition(spec.x, 0, 0);
      }
      const id = useEntityId();
      if (spec.noPlace === true) engine.addComponent(id, camera.Camera, { noPlace: 1 });
      if (spec.maxX !== undefined) {
        const limits = { minX: -1000, minY: -1000, maxY: 1000, minZ: -1000, maxZ: 1000 };
        engine.addComponent(id, camera.CameraBounds, { ...limits, maxX: spec.maxX, holds: 1 });
      }
      return {};
    },
  );
  await engine.use(Eye._plugin);
  const Hero = defineActor(`FirstHero${mode}`, definePrefab([]), (spot: { x: number }) => {
    if (flat) useTransform().setPosition(spot.x, 0);
    else useTransform3D().setPosition(spot.x, 0, 0);
    return {};
  });
  await engine.use(Hero._plugin);

  /** The x of the camera that answers the centre of the view, or the code of the refusal. */
  const read = (): Answer => {
    try {
      return Math.round(renderer.screenToRay(400, 300).origin.x);
    } catch (error: unknown) {
      if (error instanceof renderer.UnavailableCameraError) return NONE;
      throw error;
    }
  };
  const view: RenderView = {
    viewportId: "",
    eye: "none",
    viewMatrix: new Float32Array(16),
    projectionMatrix: new Float32Array(16),
    pixelRect: { x: 0, y: 0, width: 0, height: 0 },
  };
  /** The x a renderer draws from: none of the cameras here is turned. */
  const drawnX = (): Answer =>
    renderer.writeCameraViews(engine, [view]) > 0
      ? Math.round(0 - (view.viewMatrix[12] ?? 0))
      : NONE;
  const reads: Answer[] = [];
  const drawn: Answer[] = [];
  engine.hooks.hook("engine:render", () => {
    drawn.push(drawnX());
  });
  const Probe = defineSystem("FirstProbe", () => {
    onUpdate(() => {
      reads.push(read());
    });
  });
  await engine.startExternal();

  /** One step: what `onUpdate` read in it, and what it drew. */
  const step = async (): Promise<[Answer | undefined, Answer | undefined]> => {
    reads.length = 0;
    drawn.length = 0;
    await engine.advance(DT);
    return [reads.at(-1), drawn.at(-1)];
  };
  /** A scene that brings the camera of `spec`, or none. `extra` runs in its setup. */
  const scene = (
    name: string,
    spec?: Spec,
    options: Parameters<typeof defineScene>[2] = {},
    extra: () => void = () => {},
  ) =>
    defineScene(
      name,
      () => {
        useSystem(Probe());
        const eyes = useActor(Eye);
        const heroes = useActor(Hero);
        onEnter((_params, info) => {
          if (info?.fresh === false || spec === undefined) return;
          const id: EntityId = eyes.spawn(spec);
          if (spec.hero !== undefined) {
            const target = heroes.spawn({ x: spec.hero });
            camera.setCameraFollow(engine, id, target, { lerp: spec.lerp ?? 1 });
          }
        });
        extra();
      },
      options,
    );
  const scenes = () => engine.inject("scenes");
  const now = (): Answer => engine.run(read);
  return { engine, Eye, step, scene, scenes, now, reads };
}

/** A read and the picture of its step both answer `x`. */
const both = (x: Answer): [Answer, Answer] => [x, x];

/** A promise and the call that ends it. */
function gate(): { wait: Promise<void>; pass: () => void } {
  let pass = (): void => {};
  const wait = new Promise<void>((resolve) => {
    pass = resolve;
  });
  return { wait, pass };
}

const turn = (): Promise<void> => new Promise((resolve) => void setTimeout(resolve, 2));

describe.each(["2D", "3D"] as const)("the first step, %s", (mode) => {
  it("read is drawn", async () => {
    const seen: Record<string, unknown> = {};
    const { step, scene, scenes, engine } = await open(mode);
    let replaceNow = false;
    const Nav = defineSystem("FirstNav", () => {
      onUpdate(() => {
        if (!replaceNow) return;
        replaceNow = false;
        void scenes().replace("A");
      });
    });
    const long = gate();
    let holds = false;
    await runScenes(
      engine,
      [
        scene("A", { x: 100 }, { keepAlive: true }),
        scene("B", { x: 300 }, {}, () => {
          useSystem(Nav());
          onTransitionEnter(() => (holds ? long.wait : undefined));
        }),
        scene("None"),
        scene("Over", { x: 500, priority: 5 }, { overlay: "modal" }),
      ],
      "A",
    );
    seen["start"] = await step();
    await scenes().push("B");
    seen["pushed over a kept scene"] = await step();
    await scenes().back();
    seen["the kept scene wakes"] = await step();
    await scenes().replace("B");
    seen["replace"] = await step();
    replaceNow = true;
    seen["replace asked in onUpdate, its step"] = await step();
    await turn();
    seen["replace asked in onUpdate, the next"] = await step();
    await scenes().replace("None");
    await step();
    await scenes().replace("B");
    seen["a camera after none"] = await step();
    await scenes().replace("A");
    await step();
    holds = true;
    const done = scenes().replace("B");
    await turn();
    seen["a long onTransitionEnter"] = await step();
    long.pass();
    await done;
    await scenes().push("Over");
    seen["a modal opens"] = await step();
    await scenes().back();
    seen["the modal closes"] = await step();

    expect(seen).toEqual({
      start: both(100),
      "pushed over a kept scene": both(300),
      "the kept scene wakes": both(100),
      replace: both(300),
      "replace asked in onUpdate, its step": both(300),
      "replace asked in onUpdate, the next": both(100),
      "a camera after none": both(300),
      "a long onTransitionEnter": both(300),
      "a modal opens": both(500),
      "the modal closes": both(300),
    });

    // A camera spawned in `onUpdate`: the read that follows it is what its step draws.
    const other = await open(mode);
    const made: Answer[] = [];
    const Job = defineSystem("FirstJob", () => {
      const eyes = useActor(other.Eye);
      onUpdate(() => {
        if (made.length > 0) return;
        eyes.spawn({ x: 700 });
        made.push(other.now());
      });
    });
    await runScenes(
      other.engine,
      [other.scene("Empty", undefined, {}, () => void useSystem(Job()))],
      "Empty",
    );
    const [, picture] = await other.step();
    expect([made, picture]).toEqual([[700], 700]);
  });

  it("no camera refuses", async () => {
    const { step, scene, scenes, engine, now } = await open(mode);
    await runScenes(engine, [scene("A", { x: 100 }), scene("None")], "A");
    await step();
    await scenes().replace("None");
    const between = now();

    expect([between, ...(await step()), now()]).toEqual([NONE, NONE, NONE, NONE]);
  });

  it("still cameras", async () => {
    const cases: Record<string, [Spec, number]> = {
      bounds: [{ x: 900, maxX: 650 }, 650],
      "a follow with no delay": [{ x: 0, hero: 700 }, 700],
      "no place": [{ noPlace: true, hero: 700, lerp: 0.1 }, 700],
    };
    const seen: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    for (const physicsHz of [60, 0]) {
      for (const [name, [spec, x]] of Object.entries(cases)) {
        const { step, scene, engine } = await open(mode, physicsHz);
        await runScenes(engine, [scene("A", spec)], "A");
        seen[`${name}, ${physicsHz} Hz`] = await step();
        expected[`${name}, ${physicsHz} Hz`] = both(x);
      }
    }
    const first = await open(mode);
    const second = await open(mode);
    await runScenes(first.engine, [first.scene("A", { x: 100 })], "A");
    await runScenes(second.engine, [second.scene("A", { x: 300 })], "A");
    seen["two engines"] = [await first.step(), await second.step()];
    expected["two engines"] = [both(100), both(300)];

    expect(seen).toEqual(expected);
  });

  it("events once", async () => {
    const { step, scene, scenes, engine } = await open(mode);
    const events: string[] = [];
    for (const name of ["camera:activate", "camera:switch", "camera:deactivate"] as const) {
      engine.hooks.hook(name, () => {
        events.push(name);
      });
    }
    await runScenes(engine, [scene("A", { x: 100 }), scene("B", { x: 300 }), scene("None")], "A");
    const [first] = await step();
    await scenes().replace("B");
    const [second] = await step();
    await scenes().replace("None");
    await step();
    await step();

    expect([first, second]).toEqual([100, 300]);
    expect(events).toEqual(["camera:activate", "camera:switch", "camera:deactivate"]);
  });
});
