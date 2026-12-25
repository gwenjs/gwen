/**
 * The 2D world option `ccdEnabled`, from the config of `Physics2DPlugin` to the bodies, on the
 * real WASM. No call here sets the value by hand.
 *
 * A ball of mass 1 and radius 0.1 flies from x 0 at 300 units per second (5 per step) towards a
 * wall of 0.1 by 4 at x 7.5. No gravity, one unit per metre.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, defineActorPool, definePrefab, useActor, useActorPool } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DConfig } from "../../src/types/index";
import { disposeWorlds, openEngine } from "../support/build-world";

const Marker = defineComponent({
  name: "WorldCcdMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

afterEach(disposeWorlds);

type Wall = "kinematic" | "dynamic";
type Pushed = { setVelocity(vx: number, vy: number): void };

/** A ball with no option of its own. */
function ballBody(): Pushed {
  const body = useDynamicBody({ mass: 1 });
  useSphereCollider({ radius: 0.1 });
  return body;
}

function wallBody(kind: Wall): Pushed {
  const body = kind === "kinematic" ? useKinematicBody() : useDynamicBody({ mass: 100 });
  useBoxCollider({ w: 0.1, h: 4 });
  return body;
}

async function openWorld(config: Physics2DConfig) {
  const { handle } = await openEngine(64);
  const { engine } = handle;
  const scene = { maxEntities: 64, pixelsPerMeter: 1, gravity: { x: 0, y: 0 } };
  await engine.use(Physics2DPlugin({ ...scene, ...config }));
  const physics = engine.inject("physics2d");
  const x = (id: EntityId) => physics.getPosition(id)?.x ?? Number.NaN;

  /** An actor at `at`, its body launched at `vx` once spawned. */
  const spawn = async (setup: () => Pushed, at: number, vx: number) => {
    let body: Pushed | undefined;
    const def = defineActor(Prefab, () => {
      body = setup();
      return {};
    });
    await engine.use(def._plugin);
    const id = engine.run(() => useActor(def).spawn({ at: [at, 0] }));
    body?.setVelocity(vx, 0);
    return id;
  };
  const wall = (kind: Wall, vx = -1) => spawn(() => wallBody(kind), 7.5, vx);
  const ball = () => spawn(ballBody, 0, 300);
  /** A ball of the service, with its own `ccdEnabled`. */
  const ownBall = (ccdEnabled: boolean) => {
    const id = engine.createEntity();
    const initialVelocity = { vx: 300, vy: 0 };
    physics.addRigidBody(id, "dynamic", 0, 0, { mass: 1, ccdEnabled, initialVelocity });
    physics.addBallCollider(id, 0.1);
    return id;
  };
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  /** Where the ball is: `short` when it has not reached the wall. */
  const side = (ballId: EntityId, wallId: EntityId) => {
    if (!(x(ballId) > 6)) return "short";
    return x(ballId) < x(wallId) ? "stopped" : "passed";
  };
  return { engine, spawn, wall, ball, ownBall, advance, side };
}

/** One crash in a fresh world. `own` is the `ccdEnabled` of the ball, absent for no option. */
async function crash(config: Physics2DConfig, kind: Wall, own?: boolean, wallSpeed = -1) {
  const world = await openWorld(config);
  const wall = await world.wall(kind, wallSpeed);
  const ball = own === undefined ? await world.ball() : world.ownBall(own);
  await world.advance(4);
  return world.side(ball, wall);
}

/** The same crash against a moving kinematic wall, then against a slow dynamic wall. */
const bothWalls = async (config: Physics2DConfig, own?: boolean) => [
  await crash(config, "kinematic", own),
  await crash(config, "dynamic", own),
];
const STOPPED = ["stopped", "stopped"];
const PASSED = ["passed", "passed"];

describe("the ccdEnabled option of the 2D world", () => {
  it("the world true stops a fast ball at thin moving walls", async () => {
    expect([await bothWalls({ ccdEnabled: true }), await bothWalls({})]).toEqual([STOPPED, PASSED]);
  });

  it("high and esport turn the world ccd on, low and medium do not", async () => {
    const seen = {
      high: await bothWalls({ qualityPreset: "high" }),
      esport: await bothWalls({ qualityPreset: "esport" }),
      low: await bothWalls({ qualityPreset: "low" }),
      medium: await bothWalls({ qualityPreset: "medium" }),
    };
    expect(seen).toEqual({ high: STOPPED, esport: STOPPED, low: PASSED, medium: PASSED });
  });

  it("a false in the config wins over the high preset", async () => {
    const off = await bothWalls({ qualityPreset: "high", ccdEnabled: false });
    const alone = await bothWalls({ qualityPreset: "high" });
    expect([off, alone]).toEqual([PASSED, STOPPED]);
  });

  it("the option of a body wins over the world both ways", async () => {
    const offInOn = await bothWalls({ ccdEnabled: true }, false);
    const onInOff = await bothWalls({ ccdEnabled: false }, true);
    const noneInOn = await bothWalls({ ccdEnabled: true });
    expect([offInOn, onInOff, noneInOn]).toEqual([PASSED, STOPPED, STOPPED]);
  });

  it("two engines do not share the world value", async () => {
    for (const kind of ["kinematic", "dynamic"] as const) {
      const on = await openWorld({ ccdEnabled: true });
      const off = await openWorld({ ccdEnabled: false });
      const inOn = { wall: await on.wall(kind), ball: await on.ball() };
      const inOff = { wall: await off.wall(kind), ball: await off.ball() };
      for (let step = 0; step < 4; step += 1) {
        await on.advance(1);
        await off.advance(1);
      }
      const seen = [on.side(inOn.ball, inOn.wall), off.side(inOff.ball, inOff.wall)];
      expect(seen, kind).toEqual(["stopped", "passed"]);
    }
  });

  it("a ball with its own true still stops at a dynamic wall with no option", async () => {
    const seen: string[] = [];
    for (const qualityPreset of ["high", "esport"] as const) {
      for (const wallSpeed of [-1, -10]) {
        seen.push(await crash({ qualityPreset }, "dynamic", true, wallSpeed));
      }
    }
    expect(seen).toEqual(["stopped", "stopped", "stopped", "stopped"]);
  });

  it("a pooled actor keeps the world rule on its second life", async () => {
    for (const kind of ["kinematic", "dynamic"] as const) {
      const world = await openWorld({ ccdEnabled: true });
      let lives = 0;
      let body: Pushed | undefined;
      const def = defineActor(Prefab, () => {
        lives += 1;
        body = ballBody();
        return {};
      });
      await world.engine.use(def._plugin);
      // Room to spare: a full pool logs an error.
      const poolDef = defineActorPool(def, { size: 4 });
      await world.engine.use(poolDef.plugin);
      const pool = world.engine.run(() => useActorPool(poolDef));
      const seen: string[] = [];
      for (let life = 0; life < 2; life += 1) {
        const wall = await world.wall(kind);
        const ball = pool.acquire({ at: [0, 0] });
        body?.setVelocity(300, 0);
        await world.advance(4);
        seen.push(world.side(ball, wall));
        pool.release(ball);
        world.engine.destroyEntity(wall);
        await world.advance(1);
      }
      // One run of the factory: the second ball is the first actor again.
      expect([seen, lives], kind).toEqual([STOPPED, 1]);
    }
  });
});
