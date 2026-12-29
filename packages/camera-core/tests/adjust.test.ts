/**
 * @file `addCameraAdjuster`: a package writes a camera once it has its place. Real engine, real
 * `CameraSystem`, the state that the renderer reads in `engine:render`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { unpackEntityId, type EntityId, type GwenEngine } from "#gwen/core";
import { definePlugin } from "@gwenjs/kit/plugin";
import { CoreErrorCodes, type GwenErrorPayload } from "@gwenjs/schema";
import {
  addCameraAdjuster,
  addCameraShake,
  Camera,
  CameraBounds,
  CameraTargetStatus,
  getCameraTargetReader,
  type CameraAdjuster,
} from "../src/index.js";
import { makeTargets } from "./helpers/follow-target.js";
import {
  addCamera,
  cameraActor,
  closeGames,
  follow,
  openGame,
  show,
  startLevels,
} from "./helpers/place.js";

afterEach(closeGames);

/** Bounds that limit nothing. */
const FREE = {
  minX: -Infinity,
  maxX: Infinity,
  minY: -Infinity,
  maxY: Infinity,
  minZ: -Infinity,
  maxZ: Infinity,
};

/** Adds an adjuster, once it is sure that the package gives the verb. */
function add(engine: GwenEngine, owner: string, adjust: CameraAdjuster): () => void {
  expect(addCameraAdjuster, "@gwenjs/camera-core gives addCameraAdjuster").toBeTypeOf("function");
  return addCameraAdjuster(engine, owner, adjust);
}

interface Shot {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
}

/** What the renderer reads on `viewport`, one entry for each picture. */
function shots(engine: GwenEngine, viewport = "main"): (Shot | undefined)[] {
  const seen: (Shot | undefined)[] = [];
  engine.hooks.hook("engine:render", () => {
    const state = engine.inject("cameraManager").get(viewport);
    if (state === undefined) {
      seen.push(undefined);
      return;
    }
    const { position, rotation } = state.worldTransform;
    const { x, y, z } = rotation;
    seen.push({ ...position, rotX: x, rotY: y, rotZ: z });
  });
  return seen;
}

function errorsOf(engine: GwenEngine): GwenErrorPayload[] {
  const events: GwenErrorPayload[] = [];
  engine.errors.on((event) => events.push(event));
  return events;
}

/** The yaw of a camera at (x, z) that faces (targetX, targetZ): forward is -z. */
function yawTo(x: number, z: number, targetX: number, targetZ: number): number {
  return Math.atan2(x - targetX, z - targetZ);
}

/** A look-at, as a package writes it. `last` holds the pose of its last read. */
function lookAt(engine: GwenEngine, target: () => EntityId | undefined) {
  const reader = getCameraTargetReader(engine);
  const last = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, scaleX: 1, scaleY: 1, scaleZ: 1 };
  const adjust: CameraAdjuster = (camera) => {
    const id = target();
    if (id === undefined) return;
    const { index, generation } = unpackEntityId(id);
    if (reader.read3D(index, generation, last) !== CameraTargetStatus.Ok) return;
    const dx = last.x - camera.x;
    const dy = last.y - camera.y;
    const dz = last.z - camera.z;
    camera.rotX = Math.atan2(dy, Math.hypot(dx, dz));
    camera.rotY = yawTo(camera.x, camera.z, last.x, last.z);
    camera.rotZ = 0;
  };
  return { adjust, last };
}

const grid: CameraAdjuster = (camera) => {
  camera.x = Math.round(camera.x);
  camera.y = Math.round(camera.y);
};

const rotationOf = (engine: GwenEngine, camera: EntityId) => {
  const { rotX, rotY, rotZ } = engine.getComponent(camera, Camera) ?? {};
  return [rotX, rotY, rotZ];
};

describe("a camera adjuster", () => {
  it("writes are drawn, not XR", async () => {
    const engine = await openGame();
    const targets = await makeTargets(engine);
    await engine.startExternal();
    const hero = targets.spawn(500, 40);
    await show(engine, 1);
    const camera = addCamera(engine, { noPlace: 0 });
    follow(engine, camera, hero, { lerp: 1 });
    engine.addComponent(camera, CameraBounds, { ...FREE, maxX: 300, holds: 1 });
    addCamera(engine, { projectionType: 2 }, "minimap");
    addCamera(engine, { active: 0 }, "minimap");
    const given: string[] = [];
    add(engine, "writer", (view) => {
      given.push(`${view.cameraId === camera} ${view.viewportId} ${view.x},${view.y}`);
      view.x = 10;
      view.y = 20;
      view.z = 30;
      view.rotX = 0.25;
      view.rotY = 0.5;
      view.rotZ = 0.75;
    });
    const seen = shots(engine);
    await show(engine, 1);
    // After the follow and the bounds: the adjuster got the clamped place of this step.
    expect(given).toEqual(["true main 300,40"]);
    expect(seen).toEqual([{ x: 10, y: 20, z: 30, rotX: 0.25, rotY: 0.5, rotZ: 0.75 }]);
  });

  it("the first picture looks at the hero", async () => {
    const engine = await openGame();
    const targets = await makeTargets(engine, "3d");
    const camera = await cameraActor(engine, { kind: "3d" });
    const aim: { hero?: EntityId | undefined } = {};
    add(engine, "look-at", lookAt(engine, () => aim.hero).adjust);
    const scenes = await startLevels(engine, targets, [
      {
        name: "Meadow",
        camera,
        hero: { x: 400, y: 200 },
        opts: { lerp: 0.1, offset: { x: 100, y: 50, z: 200 } },
      },
    ]);
    aim.hero = scenes.entered.get("Meadow")?.hero;
    const seen = shots(engine);
    await engine.advance(1 / 1000);
    expect(engine.frame.steps).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ x: 500, y: 250, z: 200, rotZ: 0 });
    expect(seen[0]?.rotY).toBeCloseTo(Math.atan2(100, 200), 5);
    expect(seen[0]?.rotX).toBeCloseTo(Math.atan2(-50, Math.hypot(100, 200)), 5);
  });

  it("a held ortho aims at once", async () => {
    const engine = await openGame(60, undefined, { width: 400, height: 300 });
    const targets = await makeTargets(engine, "3d");
    const camera = await cameraActor(engine, { kind: "2d" });
    const aim: { hero?: EntityId | undefined } = {};
    add(engine, "look-at", lookAt(engine, () => aim.hero).adjust);
    const scenes = await startLevels(engine, targets, [
      {
        name: "Meadow",
        camera,
        hero: { x: 1000, y: 300 },
        opts: { lerp: 1, offset: { x: 0, y: 0, z: 100 }, source: "3d" },
        onSpawn: (id) =>
          engine.addComponent(id, CameraBounds, {
            ...FREE,
            minX: 0,
            maxX: 1000,
            minY: 0,
            maxY: 600,
            holds: 0,
          }),
      },
    ]);
    aim.hero = scenes.entered.get("Meadow")?.hero;
    const seen = shots(engine);
    await engine.advance(1 / 1000);
    expect(engine.frame.steps).toBe(0);
    expect(seen[0]).toMatchObject({ x: 800, y: 300, z: 100 });
    expect(seen[0]?.rotY).toBeCloseTo(-1.107, 3);
  });

  it("the aim uses the place of this step", async () => {
    const engine = await openGame();
    const targets = await makeTargets(engine, "3d");
    await engine.startExternal();
    const hero = targets.spawn(0);
    await show(engine, 1);
    const views = ["main", "minimap"].map((viewport) => {
      const camera = addCamera(engine, { projectionType: 1, noPlace: 0 }, viewport);
      const lerp = viewport === "main" ? 1 : 0.3;
      follow(engine, camera, hero, { lerp, offset: { z: 200 } });
      return { camera, seen: shots(engine, viewport) };
    });
    const { adjust, last } = lookAt(engine, () => hero);
    add(engine, "look-at", adjust);
    for (let step = 1; step <= 6; step += 1) {
      targets.move(hero, step * 100);
      await show(engine, 1);
      for (const { camera, seen } of views) {
        const shot = seen.at(-1);
        expect(shot?.x).toBeCloseTo(engine.getComponent(camera, Camera)?.x ?? NaN, 3);
        expect(shot?.rotY).toBeCloseTo(yawTo(shot?.x ?? NaN, shot?.z ?? NaN, last.x, last.z), 5);
      }
    }
    for (const { seen } of views) {
      expect((seen.at(-1)?.x ?? 0) - (seen.at(-2)?.x ?? 0)).toBeGreaterThan(20);
    }
  });

  it("shake on writes, not kept", async () => {
    const engine = await openGame();
    await engine.startExternal();
    const camera = addCamera(engine, { projectionType: 1, noPlace: 0 });
    addCameraShake(engine, camera, 1, { decay: 4, maxOffset: 10, maxAngle: 0.2 });
    let turned = false;
    add(engine, "writer", (view) => {
      view.x = 5;
      if (turned) return;
      turned = true;
      view.rotX = 0.125;
      view.rotY = 0.25;
      view.rotZ = 0.5;
    });
    const seen = shots(engine);
    await show(engine, 40);
    for (const shot of seen.slice(0, 10)) {
      expect(Math.abs((shot?.x ?? 0) - 5)).toBeGreaterThan(1e-3);
      expect(Math.abs((shot?.rotY ?? 0) - 0.25)).toBeGreaterThan(1e-4);
    }
    // The trauma is spent: the written values show as they are.
    expect(seen.at(-1)).toEqual({ x: 5, y: 0, z: 0, rotX: 0.125, rotY: 0.25, rotZ: 0.5 });
    expect(rotationOf(engine, camera)).toEqual([0.125, 0.25, 0.5]);
    expect(engine.getComponent(camera, Camera)?.x).toBe(0);
  });

  it("engines and unuse", async () => {
    const [first, second] = [await openGame(), await openGame()];
    for (const engine of [first, second]) {
      await engine.startExternal();
      addCamera(engine, { noPlace: 0 });
    }
    add(first, "one", (view) => {
      view.x += 1;
    });
    add(second, "two", (view) => {
      view.x += 2;
    });
    const Aimer = definePlugin(() => ({
      name: "aimer",
      setup() {
        add(first, "aimer", (view) => {
          view.y = 7;
        });
      },
    }));
    await first.use(Aimer());
    const seen = [shots(first), shots(second)];
    await show(first, 2);
    await show(second, 2);
    expect(seen.map((all) => [all.at(-1)?.x, all.at(-1)?.y])).toEqual([
      [1, 7],
      [2, 0],
    ]);
    await first.unuse("aimer");
    await show(first, 1);
    expect([seen[0]?.at(-1)?.x, seen[0]?.at(-1)?.y]).toEqual([1, 0]);
  });

  it("a throw is reported once", async () => {
    const engine = await openGame();
    await engine.startExternal();
    addCamera(engine, { noPlace: 0 });
    addCamera(engine, { noPlace: 0 }, "minimap");
    const events = errorsOf(engine);
    let calls = 0;
    add(engine, "bad", () => {
      calls += 1;
      throw new Error("boom");
    });
    add(engine, "good", (view) => {
      view.y = 3;
    });
    const seen = [shots(engine), shots(engine, "minimap")];
    await show(engine, 3);
    expect(calls).toBe(1);
    expect(events.map(({ code, target }) => ({ code, target }))).toEqual([
      {
        code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
        target: { kind: "plugin", id: "bad", name: "bad" },
      },
    ]);
    expect(seen.map((all) => all.map((shot) => shot?.y))).toEqual([
      [3, 3, 3],
      [3, 3, 3],
    ]);
  });

  it("a place does not move the follow", async () => {
    const engine = await openGame();
    const targets = await makeTargets(engine);
    await engine.startExternal();
    const hero = targets.spawn(400);
    await show(engine, 1);
    const [aimed, twin] = ["main", "minimap"].map((viewport) => {
      const camera = addCamera(engine, { noPlace: 0 }, viewport);
      follow(engine, camera, hero, { lerp: 0.5 });
      engine.addComponent(camera, CameraBounds, { ...FREE, maxX: 300, holds: 1 });
      return { camera, seen: shots(engine, viewport) };
    });
    add(engine, "writer", (view) => {
      if (view.cameraId === aimed?.camera) view.x = 5000;
    });
    const placeOf = (id: EntityId | undefined) =>
      id === undefined ? undefined : engine.getComponent(id, Camera)?.x;
    const kept: (number | undefined)[] = [];
    for (let step = 0; step < 4; step += 1) {
      await show(engine, 1);
      expect(placeOf(aimed?.camera)).toBe(placeOf(twin?.camera));
      kept.push(placeOf(aimed?.camera));
    }
    expect(kept).toEqual([200, 300, 300, 300]);
    expect(aimed?.seen.map((shot) => shot?.x)).toEqual([5000, 5000, 5000, 5000]);
  });

  it("a pixel grid keeps a slow follow", async () => {
    const engine = await openGame();
    const targets = await makeTargets(engine);
    await engine.startExternal();
    const hero = targets.spawn(100.25, 40.75);
    await show(engine, 1);
    follow(engine, addCamera(engine, { noPlace: 0 }), hero, { lerp: 0.1 });
    add(engine, "grid", grid);
    const seen = shots(engine);
    await show(engine, 120);
    expect(seen.every((shot) => Number.isInteger(shot?.x) && Number.isInteger(shot?.y))).toBe(true);
    expect(Math.abs((seen.at(-1)?.x ?? 0) - 100.25)).toBeLessThan(0.5);
    expect(Math.abs((seen.at(-1)?.y ?? 0) - 40.75)).toBeLessThan(0.5);
  });

  it("the second reads what the first wrote", async () => {
    const drawn: (Shot | undefined)[] = [];
    for (const order of [
      ["grid", "look-at"],
      ["look-at", "grid"],
    ]) {
      const engine = await openGame();
      const targets = await makeTargets(engine, "3d");
      await engine.startExternal();
      const hero = targets.spawn(100);
      await show(engine, 1);
      const camera = addCamera(engine, { projectionType: 1, noPlace: 0 });
      follow(engine, camera, hero, { lerp: 1, offset: { x: 50.375, z: 200 } });
      const byName = { grid, "look-at": lookAt(engine, () => hero).adjust };
      for (const name of order) {
        add(engine, name, name === "grid" ? byName.grid : byName["look-at"]);
      }
      const seen = shots(engine);
      await show(engine, 1);
      drawn.push(seen.at(-1));
    }
    const [rounded, raw] = drawn;
    expect([rounded?.x, raw?.x]).toEqual([150, 150]);
    expect(rounded?.rotY).toBeCloseTo(Math.atan2(50, 200), 6);
    expect(raw?.rotY).toBeCloseTo(Math.atan2(50.375, 200), 6);
  });

  it("a half written pose is put back", async () => {
    const engine = await openGame();
    await engine.startExternal();
    const camera = addCamera(engine, { x: 10, rotY: 0.5, noPlace: 0 });
    const events = errorsOf(engine);
    add(engine, "half", (view) => {
      view.x = 999;
      view.rotY = 1;
      throw new Error("half");
    });
    const seen = shots(engine);
    await show(engine, 2);
    const before = { x: 10, y: 0, z: 0, rotX: 0, rotY: 0.5, rotZ: 0 };
    expect(seen).toEqual([before, before]);
    expect(rotationOf(engine, camera)).toEqual([0, 0.5, 0]);
    expect(events).toHaveLength(1);
  });

  it("NaN with no throw is put back", async () => {
    const engine = await openGame();
    await engine.startExternal();
    const camera = addCamera(engine, { x: 10, rotY: 0.5, noPlace: 0 });
    const events = errorsOf(engine);
    add(engine, "nan", (view) => {
      view.y = 4;
      view.x = NaN;
    });
    // A rotation is kept in a 32-bit float: 1e39 is an infinity there.
    add(engine, "huge", (view) => {
      view.z = 4;
      view.rotZ = 1e39;
    });
    const seen = shots(engine);
    await show(engine, 2);
    const before = { x: 10, y: 0, z: 0, rotX: 0, rotY: 0.5, rotZ: 0 };
    expect(seen).toEqual([before, before]);
    expect(rotationOf(engine, camera)).toEqual([0, 0.5, 0]);
    expect(events.map((event) => event.target?.id)).toEqual(["nan", "huge"]);

    // A value that is not finite before the adjuster is not its write: it stays.
    const other = await openGame();
    await other.startExternal();
    addCamera(other, { x: NaN, noPlace: 0 });
    const others = errorsOf(other);
    add(other, "idle", () => {});
    await show(other, 2);
    expect(others).toEqual([]);
  });

  it("earlier writes survive", async () => {
    const engine = await openGame();
    await engine.startExternal();
    const camera = addCamera(engine, { x: 10, noPlace: 0 });
    add(engine, "first", (view) => {
      view.x = 20;
      view.rotY = 0.25;
    });
    add(engine, "second", (view) => {
      view.x = 999;
      view.rotY = 2;
      throw new Error("second");
    });
    const seen = shots(engine);
    await show(engine, 1);
    expect(seen.at(-1)).toMatchObject({ x: 20, rotY: 0.25 });
    expect(rotationOf(engine, camera)).toEqual([0, 0.25, 0]);
  });

  it("dispose twice and from inside", async () => {
    const engine = await openGame();
    await engine.startExternal();
    addCamera(engine, { noPlace: 0 });
    const ran: string[] = [];
    const disposeFirst: () => void = add(engine, "a", () => {
      ran.push("a");
      disposeFirst();
      disposeFirst();
    });
    const disposeSecond = add(engine, "b", () => ran.push("b"));
    add(engine, "c", () => ran.push("c"));
    await show(engine, 1);
    expect(ran).toEqual(["a", "b", "c"]);
    disposeSecond();
    disposeSecond();
    ran.length = 0;
    await show(engine, 1);
    expect(ran).toEqual(["c"]);
  });

  it("a destroy inside waits", async () => {
    const engine = await openGame();
    await engine.startExternal();
    const camera = addCamera(engine, { noPlace: 0 });
    addCamera(engine, { x: 8, noPlace: 0 }, "minimap");
    add(engine, "ender", (view) => {
      if (view.cameraId !== camera) return;
      view.x = 30;
      engine.destroyEntity(view.cameraId);
    });
    const seen = [shots(engine), shots(engine, "minimap")];
    await show(engine, 2);
    expect(seen.map((all) => all.map((shot) => shot?.x))).toEqual([
      [30, undefined],
      [8, 8],
    ]);
    expect(engine.isAlive(camera)).toBe(false);
  });
});
