/**
 * Bit-for-bit pin of a solver-heavy 2D world after 600 steps (#1866, part 1).
 * The words are the f32 bits of x, y and rotation of every body, recorded on a real WASM.
 * A red run means the simulation changed. Do not refresh the literals with --update.
 */

import { describe, expect, it } from "vitest";
import { unpackEntityId, type EntityId } from "@gwenjs/schema";
import { createRealEngine } from "@gwenjs/core/testing";
import { Physics2DPlugin, type Physics2DPose } from "@gwenjs/physics2d";

const STEPS = 600;
const DT = 1 / 60;
const GRAVITY_Y = -9.81;

// The ground: a fixed box. Its top is y = -0.5.
const GROUND = { x: 0, y: -1, hw: 20, hh: 0.5 };
// The sensor: a fixed box, 0.2 above the ground and under the pile. It touches nothing at rest.
const SENSOR = { x: 0.6, y: 0, hw: 0.5, hh: 0.3, colliderId: 1 };
// The kinematic body: left of the pile, 0.1 above the ground. It moves right at each step.
const PUSHER = { x: -6.5, y: 0.6, hw: 0.3, hh: 1, dx: 0.01 };

/** `ry` is the half height of a box. A ball has none: `rx` is its radius. */
interface Piece {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly rx: number;
  readonly ry?: number;
  readonly friction: number;
  readonly restitution: number;
}

// Centres are 1.2 apart and no shape reaches further than 0.54 from its centre: no two overlap.
// The lowest shape stays above the sensor.
// prettier-ignore
const PILE: readonly Piece[] = [
  { x: -4.2, y: 1.0, angle: 0.3, rx: 0.35, ry: 0.25, friction: 0.5, restitution: 0.1 },
  { x: -3.0, y: 1.0, angle: 0, rx: 0.3, friction: 0.2, restitution: 0.5 },
  { x: -1.8, y: 1.0, angle: -0.7, rx: 0.25, ry: 0.38, friction: 0.8, restitution: 0 },
  { x: -0.6, y: 1.0, angle: 0, rx: 0.45, friction: 0.4, restitution: 0.2 },
  { x: 0.6, y: 1.0, angle: 1.1, rx: 0.38, ry: 0.3, friction: 0.3, restitution: 0.3 },
  { x: 1.8, y: 1.0, angle: 0, rx: 0.2, friction: 0.9, restitution: 0.6 },
  { x: 3.0, y: 1.0, angle: -0.2, rx: 0.3, ry: 0.3, friction: 0.6, restitution: 0.05 },
  { x: 4.2, y: 1.0, angle: 0, rx: 0.4, friction: 0.1, restitution: 0.4 },
  { x: -4.2, y: 2.2, angle: 0, rx: 0.42, friction: 0.7, restitution: 0.15 },
  { x: -3.0, y: 2.2, angle: 0.9, rx: 0.32, ry: 0.36, friction: 0.45, restitution: 0.25 },
  { x: -1.8, y: 2.2, angle: 0, rx: 0.22, friction: 0.55, restitution: 0.7 },
  { x: -0.6, y: 2.2, angle: -1.3, rx: 0.38, ry: 0.2, friction: 0.25, restitution: 0 },
  { x: 0.6, y: 2.2, angle: 0, rx: 0.35, friction: 0.65, restitution: 0.1 },
  { x: 1.8, y: 2.2, angle: 0.5, rx: 0.2, ry: 0.2, friction: 1.0, restitution: 0.35 },
  { x: 3.0, y: 2.2, angle: 0, rx: 0.48, friction: 0.35, restitution: 0.2 },
  { x: 4.2, y: 2.2, angle: -0.4, rx: 0.34, ry: 0.28, friction: 0.5, restitution: 0.45 },
  { x: -4.2, y: 3.4, angle: 0.6, rx: 0.28, ry: 0.34, friction: 0.15, restitution: 0.3 },
  { x: -3.0, y: 3.4, angle: 0, rx: 0.37, friction: 0.75, restitution: 0 },
  { x: -1.8, y: 3.4, angle: -0.9, rx: 0.36, ry: 0.36, friction: 0.4, restitution: 0.15 },
  { x: -0.6, y: 3.4, angle: 0, rx: 0.27, friction: 0.85, restitution: 0.55 },
  { x: 0.6, y: 3.4, angle: 0.2, rx: 0.3, ry: 0.22, friction: 0.6, restitution: 0.1 },
  { x: 1.8, y: 3.4, angle: 0, rx: 0.43, friction: 0.2, restitution: 0.25 },
  { x: 3.0, y: 3.4, angle: 1.4, rx: 0.24, ry: 0.37, friction: 0.7, restitution: 0.4 },
  { x: 4.2, y: 3.4, angle: 0, rx: 0.26, friction: 0.5, restitution: 0.65 },
  { x: -4.2, y: 4.6, angle: 0, rx: 0.33, friction: 0.3, restitution: 0.5 },
  { x: -3.0, y: 4.6, angle: -0.5, rx: 0.37, ry: 0.24, friction: 0.95, restitution: 0.05 },
  { x: -1.8, y: 4.6, angle: 0, rx: 0.4, friction: 0.45, restitution: 0.3 },
  { x: -0.6, y: 4.6, angle: 1.2, rx: 0.22, ry: 0.3, friction: 0.55, restitution: 0.2 },
  { x: 0.6, y: 4.6, angle: 0, rx: 0.24, friction: 0.8, restitution: 0.35 },
  { x: 1.8, y: 4.6, angle: -1.1, rx: 0.34, ry: 0.34, friction: 0.25, restitution: 0.1 },
  { x: 3.0, y: 4.6, angle: 0, rx: 0.31, friction: 0.65, restitution: 0.45 },
  { x: 4.2, y: 4.6, angle: 0.8, rx: 0.29, ry: 0.23, friction: 0.4, restitution: 0.25 },
];

interface Contact {
  readonly entityA: EntityId;
  readonly entityB: EntityId;
  readonly started: boolean;
}

interface SceneRun {
  /** One row per body: ground, sensor, kinematic body, then the pile in `PILE` order. */
  readonly words: number[][];
  readonly poses: Physics2DPose[];
  readonly contacts: Contact[];
  readonly sensor: EntityId;
  readonly pile: readonly EntityId[];
}

const NAMED = 0;
const FIRST_PILE_ROW = 3;

function bits(pose: Physics2DPose): number[] {
  return Array.from(new Uint32Array(new Float32Array([pose.x, pose.y, pose.rotation]).buffer));
}

/** Boot a real engine, run the scene for 600 steps, read every body, dispose the engine. */
async function runScene(options: { gravityY: number; pusherDx: number }): Promise<SceneRun> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64 });
  const { engine, bridge, advance } = handle;
  try {
    await engine.use(Physics2DPlugin({ pixelsPerMeter: 1, gravity: { y: options.gravityY } }));
    const contacts: Contact[] = [];
    engine.hooks.hook("physics:collision", (batch) => {
      for (const { entityA, entityB, started } of batch) {
        contacts.push({ entityA, entityB, started });
      }
    });
    const physics = engine.inject("physics2d");

    const ground = engine.createEntity();
    physics.addRigidBody(ground, "fixed", GROUND.x, GROUND.y);
    physics.addBoxCollider(ground, GROUND.hw, GROUND.hh);
    const sensor = engine.createEntity();
    physics.addRigidBody(sensor, "fixed", SENSOR.x, SENSOR.y);
    physics.addBoxCollider(sensor, SENSOR.hw, SENSOR.hh, {
      isSensor: true,
      colliderId: SENSOR.colliderId,
    });
    const pusher = engine.createEntity();
    physics.addRigidBody(pusher, "kinematic", PUSHER.x, PUSHER.y);
    physics.addBoxCollider(pusher, PUSHER.hw, PUSHER.hh);

    const pile = PILE.map((piece) => {
      const id = engine.createEntity();
      bridge
        .engine()
        .add_entity_transform(unpackEntityId(id).index, piece.x, piece.y, piece.angle, 1, 1);
      physics.addRigidBody(id, "dynamic");
      const material = { friction: piece.friction, restitution: piece.restitution };
      if (piece.ry === undefined) physics.addBallCollider(id, piece.rx, material);
      else physics.addBoxCollider(id, piece.rx, piece.ry, material);
      return id;
    });

    for (let step = 1; step <= STEPS; step += 1) {
      physics.setKinematicPosition(pusher, PUSHER.x + step * options.pusherDx, PUSHER.y);
      await advance(1, DT);
    }

    const poses = [ground, sensor, pusher, ...pile].map((id) => {
      const pose = physics.getPosition(id);
      if (pose === null) throw new Error("missing physics2d position");
      return pose;
    });
    return { words: poses.map(bits), poses, contacts, sensor, pile };
  } finally {
    await handle.dispose();
  }
}

const SCENE = { gravityY: GRAVITY_Y, pusherDx: PUSHER.dx };

// x, y, rotation: the f32 bits of each body after 600 steps.
// prettier-ignore
const WORDS: readonly (readonly number[])[] = [
  [0x00000000, 0xbf800000, 0x00000000], // ground
  [0x3f19999a, 0x00000000, 0x00000000], // sensor
  [0xbf000000, 0x3f19999a, 0x00000000], // kinematic body
  [0x3f79cac1, 0xbe7ee0b5, 0xbb53c7a9], // PILE[0]
  [0x3fcefdfb, 0xbe4d47bc, 0x3ede3897], // PILE[1]
  [0x402dbc3b, 0xbe7b80d1, 0xbfc72e0a], // PILE[2]
  [0x406251b3, 0xbd4d1126, 0xbe17f720], // PILE[3]
  [0x408904e3, 0xbdf654fa, 0x3fc905b9], // PILE[4]
  [0x40b2e15a, 0xbe99ae01, 0xbf3e2f0b], // PILE[5]
  [0x40cf85cc, 0xbe4cd814, 0x3916ce12], // PILE[6]
  [0x41b081f2, 0xc0b5b659, 0xbf31459b], // PILE[7]
  [0x3e5d650c, 0xbd9b0cf8, 0x3ff2540d], // PILE[8]
  [0x3fd3e365, 0x3ed5d633, 0x3fc25529], // PILE[9]
  [0x4007da02, 0xbe8f20db, 0xc00a5933], // PILE[10]
  [0x405d5ad8, 0x3f475260, 0xbfb2dd93], // PILE[11]
  [0x4092f518, 0x3f1bc48f, 0xbfd8e281], // PILE[12]
  [0x40bf91da, 0xbe99cc45, 0xbfc9169d], // PILE[13]
  [0x40d006b7, 0x3f1445fe, 0x3ed9ad71], // PILE[14]
  [0x40f4f1e1, 0xbe61742e, 0x40490ada], // PILE[15]
  [0x3f68e720, 0x3eae140e, 0x4048ebff], // PILE[16]
  [0x3fd99ab9, 0x3f8d80cc, 0xbc99af51], // PILE[17]
  [0x401975a0, 0x3eb747b4, 0xc047d69f], // PILE[18]
  [0x407eac13, 0x3f0764ac, 0xbf2514d9], // PILE[19]
  [0x40b2cee5, 0x3e87293c, 0xbf520df7], // PILE[20]
  [0x40a045ee, 0xbd89c77d, 0xc02a70b8], // PILE[21]
  [0x40e67d53, 0x3ec2b2aa, 0xbee2f4eb], // PILE[22]
  [0x40e15b63, 0xbe75f899, 0xbf18f37f], // PILE[23]
  [0x3e04fbf6, 0x3f2b3895, 0x3f4462de], // PILE[24]
  [0x3f7077cf, 0x3f6b559d, 0x4048e909], // PILE[25]
  [0x401e11b5, 0x3f8f358d, 0x3ffe35d4], // PILE[26]
  [0x40420edd, 0x3f11a892, 0x3ea0d5f8], // PILE[27]
  [0x40a3e466, 0x3f5e33b4, 0xc03134bc], // PILE[28]
  [0x40b80e52, 0x3f6b8f9c, 0x4033f241], // PILE[29]
  [0x4117e5d4, 0xbe43c4ca, 0x40284214], // PILE[30]
  [0x41048bce, 0xbe8a4a15, 0x40490d70], // PILE[31]
];
// The named box is PILE[0]: its row, read as numbers.
const NAMED_POSE = {
  x: 0.9757500290870667,
  y: -0.2489040642976761,
  rotation: -0.0032315051648765802,
};

describe("physics2d 600 steps", () => {
  it("600 steps leave every body at the recorded bit patterns", async () => {
    const run = await runScene(SCENE);
    expect(run.words).toEqual(WORDS);
  }, 60_000);

  it("a named box of the pile ends at its recorded position", async () => {
    const run = await runScene(SCENE);
    expect(run.poses[FIRST_PILE_ROW + NAMED]).toEqual(NAMED_POSE);
  }, 60_000);

  it("a named box moved and a body of the pile entered the sensor", async () => {
    const run = await runScene(SCENE);
    const start = PILE[NAMED];
    const end = run.poses[FIRST_PILE_ROW + NAMED];
    if (start === undefined || end === undefined) throw new Error("missing named box");
    expect.soft(Math.hypot(end.x - start.x, end.y - start.y)).toBeGreaterThan(0.5);

    const pile = new Set(run.pile);
    const entered = run.contacts.filter(
      ({ entityA, entityB, started }) =>
        started &&
        ((entityA === run.sensor && pile.has(entityB)) ||
          (entityB === run.sensor && pile.has(entityA))),
    );
    expect.soft(entered.length).toBeGreaterThan(0);
  }, 60_000);

  it("a second engine in the same process gets the same bit patterns", async () => {
    const first = await runScene(SCENE);
    const second = await runScene(SCENE);
    expect(second.words).toEqual(first.words);
    expect(second.words).toEqual(WORDS);
  }, 60_000);
});
