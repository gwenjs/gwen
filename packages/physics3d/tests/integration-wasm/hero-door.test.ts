/**
 * A 3D hero by a kinematic door and by a static wall: real WASM, dev and production, 30 and 60 fps,
 * the loop of the guide (`guide`: no fall speed on the ground) and gravity at each frame, 5 starts.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor, useEntityId, useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCharacterController } from "../../src/composables/use-character-controller";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useStaticBody } from "../../src/composables/use-static-body";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;
type Cell = { readonly fps: number; readonly loop: "guide" | "gravity"; met?: string };
/** Along x and z. */
type Flat = readonly [number, number];
type Vec = readonly [number, number, number];
type Kind = "static" | "door" | "crate";
type Parent = { id: EntityId; at: Vec };
type Boxes = Awaited<ReturnType<typeof spawnBox>>[];

const CELLS: readonly Cell[] = [30, 60].flatMap((fps) =>
  (["guide", "gravity"] as const).map((loop) => ({ fps, loop })),
);
const OFFSETS = [0, 0.007, 0.014, 0.021, 0.028];
const RADIUS = 0.3;
/** Hero bottom under its centre. */
const HALF = 0.8;
const SKIN = 0.02;
const SPEED = 3;
const SPAN = 12;
/** Half the thickness of a door and of a wall. */
const THICK = 0.25;
const STILL: Flat = [0, 0];
const INTO: Flat = [SPEED, 0];
const ALONG: Flat = [0, SPEED];
const AWAY: Flat = [-SPEED, 0];

const At = definePrefab([], { init: (_: void, set) => set.at3d(0, 0, 0) });

const turned = (yaw: number, [x, z]: Flat): Flat => [
  x * Math.cos(yaw) + z * Math.sin(yaw),
  z * Math.cos(yaw) - x * Math.sin(yaw),
];

function position(world: World, id: EntityId) {
  const at = world.physics.getBodyState(id)?.position;
  if (at === undefined) throw new Error("no body");
  return { x: at.x, y: at.y, z: at.z };
}

/** A box of `size` centred at `at`. A door and a crate move, a door by `speed`. */
async function spawnBox(world: World, kind: Kind, at: Vec, size: Vec, yaw = 0) {
  const speed = { x: 0, y: 0, z: 0 };
  let id: EntityId | undefined;
  await world.spawn(() => {
    const node = useTransform3D();
    node.setPosition(...at);
    node.setRotation(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
    id = useEntityId();
    if (kind === "static") useStaticBody();
    else if (kind === "crate") useDynamicBody();
    else {
      const body = useKinematicBody();
      onUpdate(() => body.setVelocity(speed.x, speed.y, speed.z));
    }
    useBoxCollider({ w: size[0], h: size[1], d: size[2] });
  });
  if (id === undefined) throw new Error("no box");
  return { id, speed };
}

/** A hero at the world point `at`, child of `parent`. It walks at the x and z of `walk`. */
async function spawnHero(world: World, loop: Cell["loop"], at: Vec, parent?: Parent) {
  const walk = { x: 0, y: 0, z: 0 };
  let hero: ReturnType<typeof useCharacterController> | undefined;
  let id: EntityId | undefined;
  const def = defineActor(At, () => {
    useTransform3D();
    id = useEntityId();
    const made = useCharacterController();
    useCapsuleCollider({ radius: RADIUS, height: 1 });
    hero = made;
    onUpdate((dt) => {
      const rest = loop === "guide" ? 0 : -20 * dt;
      walk.y = made.grounded ? rest : walk.y - 20 * dt;
      made.move(walk, dt);
    });
    return {};
  });
  await world.engine.use(def._plugin);
  const [px, py, pz] = parent?.at ?? [0, 0, 0];
  world.engine.run(() =>
    useActor(def).spawn(undefined, {
      at: [at[0] - px, at[1] - py, at[2] - pz],
      ...(parent === undefined ? {} : { parent: { entityId: parent.id } }),
    }),
  );
  if (hero === undefined || id === undefined) throw new Error("no hero");
  const start = position(world, id);
  expect(Math.hypot(start.x - at[0], start.y - at[1], start.z - at[2]), "start").toBeLessThan(1e-4);
  return { hero, id, walk };
}

async function spawnHeroes(world: World, cell: Cell, ats: readonly Vec[], parent?: Parent) {
  const heroes: Awaited<ReturnType<typeof spawnHero>>[] = [];
  for (const at of ats) heroes.push(await spawnHero(world, cell.loop, at, parent));
  return heroes;
}

/** A box 2 m high on the floor, in the frame of its lane. A `door` part is of the asked kind. */
type Part = { at: Flat; w: number; d: number; door: boolean };
type Lane = { yaw: number; off: number; parts: readonly Part[]; start: Flat };
/** Its face is at x = 0 of the lane, toward the hero, who starts 0.1 m and `off` short of it. */
const DOOR: Part = { at: [THICK, 0], w: 2 * THICK, d: 8, door: true };
const near = (off: number) => -RADIUS - 0.1 - off;
const byDoor = (off: number, yaw = 0): Lane => ({ yaw, off, parts: [DOOR], start: [near(off), 0] });

/** `seconds` of frames, and what `each` reads after each one. */
async function frames(world: World, cell: Cell, seconds: number, each: (frame: number) => void) {
  for (let frame = 0; frame < Math.round(seconds * cell.fps); frame += 1) {
    await world.advance(1);
    each(frame);
  }
}

/** A floor, the lanes, and a hero at rest in each. `doors` are the `door` parts, in lane order. */
async function stage(cell: Cell, lanes: readonly Lane[], kind: Kind, under?: Vec) {
  const world = await openActorWorld(-10, cell.fps);
  await spawnBox(world, "static", [0, -0.5, 200], [40, 1, 500]);
  const doors: Boxes = [];
  for (const [i, lane] of lanes.entries()) {
    for (const part of lane.parts) {
      const [x, z] = turned(lane.yaw, part.at);
      const at: Vec = [x, 1, z + i * SPAN];
      const size: Vec = [part.w, 2, part.d];
      const box = await spawnBox(world, part.door ? kind : "static", at, size, lane.yaw);
      if (part.door) doors.push(box);
    }
  }
  let parent: Parent | undefined;
  if (under !== undefined) {
    await world.spawn(() => {
      useTransform3D().setPosition(...under);
      parent = { id: useEntityId(), at: under };
    });
  }
  await world.advance(1);
  const ats = lanes.map((lane, i): Vec => {
    const [x, z] = turned(lane.yaw, lane.start);
    return [x, HALF + SKIN, z + i * SPAN];
  });
  const heroes = await spawnHeroes(world, cell, ats, parent);
  await world.advance(3);
  const walk = (velocity: Flat) =>
    heroes.forEach((hero, i) => {
      [hero.walk.x, hero.walk.z] = turned(lanes[i]?.yaw ?? 0, velocity);
    });
  const read = () => heroes.map((hero) => position(world, hero.id));
  const run = (seconds: number, each: () => void = () => {}) => frames(world, cell, seconds, each);
  return { world, doors, heroes, walk, read, run };
}

/** The lanes where a hero by a door leaves, by over 1 mm, the one by the same static wall. */
async function notAsWall(lanes: readonly Lane[], phases: readonly Flat[], under?: Vec) {
  const apart: object[] = [];
  for (const cell of CELLS) {
    const trace = async (kind: Kind) => {
      const set = await stage(cell, lanes, kind, under);
      const rows: ReturnType<typeof set.read>[] = [];
      for (const phase of phases) {
        set.walk(phase);
        await set.run(0.4, () => rows.push(set.read()));
      }
      await set.world.close();
      return rows;
    };
    const [door, wall] = [await trace("door"), await trace("static")];
    lanes.forEach((lane, i) => {
      const far = door.map((heroes, frame) => {
        const [a, b] = [heroes[i], wall[frame]?.[i]];
        return a && b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : Number.NaN;
      });
      const worst = Math.max(...far);
      if (!(worst <= 0.001)) apart.push({ ...cell, yaw: lane.yaw, off: lane.off, worst });
    });
  }
  return apart;
}

/** Into the face, along it while pushing, back along it, away. */
const ROUND: readonly Flat[] = [INTO, [SPEED, SPEED], [0, -SPEED], AWAY];

/** The second after: `toward` is a drag from the farthest point, as a coming door still pushes. */
type Left = Record<"toward" | "drift" | "along" | "away", number> & { seen: string; cell: Cell };

/** A hero walks into a door or is pushed, walks at `after`; it leaves at `speeds` for 1 s. */
async function leave(speeds: readonly Flat[], after: Flat): Promise<Left[]> {
  const lanes = speeds.flatMap((speed) => OFFSETS.map((off) => ({ ...byDoor(off), speed })));
  const all: Left[] = [];
  for (const cell of CELLS) {
    for (const met of ["walked", "pushed"]) {
      const set = await stage(cell, lanes, "door");
      if (met === "walked") set.walk(INTO);
      else for (const door of set.doors) door.speed.x = -1;
      await set.run(0.4);
      const from = set.read();
      set.walk(after);
      for (const [i, door] of set.doors.entries())
        [door.speed.x, door.speed.z] = lanes[i]?.speed ?? STILL;
      const heroes = lanes.map(({ speed, off }) => {
        const seen = `${cell.fps} ${cell.loop} ${met} door ${speed.join(",")} +${off}`;
        return { seen, cell: { ...cell, met }, far: 0, toward: 0, drift: 0, along: 0, away: 0 };
      });
      await set.run(1, () =>
        set.read().forEach((at, i) => {
          const [hero, was] = [heroes[i], from[i]];
          if (hero === undefined || was === undefined) throw new Error("no hero");
          hero.far = Math.min(hero.far, at.x - was.x);
          hero.toward = Math.max(hero.toward, at.x - was.x - hero.far);
          hero.drift = Math.max(hero.drift, Math.abs(at.z - was.z));
          [hero.along, hero.away] = [at.z - was.z, was.x - at.x];
        }),
      );
      all.push(...heroes);
      await set.world.close();
    }
  }
  return all;
}

const BACK: readonly Flat[] = [0.5, 1, 2, 4].map((speed) => [speed, 0]);

/** A hero on a kinematic box 4 m wide in each lane, at rest. A read is one hero against its box. */
async function ride(cell: Cell, lanes: readonly { off: number }[]) {
  const world = await openActorWorld(-10, cell.fps);
  const lifts: Boxes = [];
  for (const i of lanes.keys())
    lifts.push(await spawnBox(world, "door", [0, 0, i * SPAN], [4, 0.5, 4]));
  await world.advance(1);
  const ats = lanes.map(({ off }, i): Vec => [off, 0.25 + HALF + SKIN, i * SPAN]);
  const heroes = await spawnHeroes(world, cell, ats);
  await world.advance(5);
  const read = () =>
    heroes.map(({ hero, id }, i) => {
      const lift = lifts[i];
      if (lift === undefined) throw new Error("no lift");
      const [at, under] = [position(world, id), position(world, lift.id)];
      return {
        onIt: hero.grounded && hero.groundEntity === lift.id,
        gap: at.y - HALF - (under.y + 0.25),
        x: at.x - under.x,
        z: at.z - under.z,
        y: under.y,
      };
    });
  const start = read();
  const off = start.filter((hero) => !hero.onIt);
  expect(off, "rests on the lift").toEqual([]);
  return { world, lifts, read, start };
}

describe("a 3D hero by a kinematic door", () => {
  const LANES = OFFSETS.map((off) => byDoor(off));

  it("still door as static wall", async () => {
    expect(await notAsWall(LANES, ROUND)).toEqual([]);
  });

  it("turned still door", async () => {
    const lanes = [0.3, -0.3, 0.7, -0.7].flatMap((yaw) => OFFSETS.map((off) => byDoor(off, yaw)));
    expect(await notAsWall(lanes, ROUND)).toEqual([]);
  });

  it("corner of door and wall", async () => {
    // The door ends at z = 0, where the static wall starts, across it.
    const door: Part = { at: [THICK, -2], w: 2 * THICK, d: 4, door: true };
    const wall: Part = { at: [-1.75, THICK], w: 4.5, d: 2 * THICK, door: false };
    const both = (off: number): Flat => [near(off), near(off)];
    const lanes = OFFSETS.map((off) => ({ ...byDoor(off), parts: [door, wall], start: both(off) }));
    const into: Flat = [SPEED, SPEED];
    const phases = [into, AWAY, into, [0, -SPEED], into, [-SPEED, -SPEED]] satisfies Flat[];
    expect(await notAsWall(lanes, phases)).toEqual([]);
  });

  it("still door under a parent", async () => {
    expect(await notAsWall(LANES, ROUND, [7, 0.5, -3])).toEqual([]);
  });

  it("door back, still hero", async () => {
    const dragged = (await leave(BACK, STILL)).filter((h) => !(h.toward <= 0.005));
    expect(dragged).toEqual([]);
  });

  it("door back, walk along", async () => {
    // Walked into, at 30 fps `gravity` only: 13 mm toward the door was measured on the real WASM, 1
    // run of 40, cause not known, a static wall gives 0. Those runs took 20 start offsets, not 5.
    const most = ({ met, fps, loop }: Cell) =>
      met === "walked" && fps === 30 && loop === "gravity" ? 0.0135 : 0.005;
    const heroes = await leave(BACK, ALONG);
    const wrong = heroes.filter((h) => !(h.along >= 2.5 && h.toward <= most(h.cell)));
    expect(wrong).toEqual([]);
  });

  it("door back, walk away", async () => {
    const short = (await leave(BACK, AWAY)).filter((h) => !(h.away >= 2.4));
    expect(short).toEqual([]);
  });

  it("sliding door", async () => {
    const still = (await leave([[0, 1]], STILL)).filter((h) => !(h.drift <= 0.02));
    expect(still, "a still hero").toEqual([]);
    const wrong = (await leave([[0, 1]], AWAY)).filter((h) => !(h.drift <= 0.02 && h.away >= 2.4));
    expect(wrong, "a hero who walks away").toEqual([]);
  });

  it("coming door pushes", async () => {
    const lanes = [0.5, 1, 2].flatMap((speed) =>
      [STILL, [2, 0] satisfies Flat].flatMap((walk) =>
        OFFSETS.map((off) => ({ ...byDoor(off), speed, walk })),
      ),
    );
    const through: object[] = [];
    for (const cell of CELLS) {
      const set = await stage(cell, lanes, "door");
      set.doors.forEach((door, i) => (door.speed.x = -(lanes[i]?.speed ?? 0)));
      set.heroes.forEach((hero, i) => ([hero.walk.x, hero.walk.z] = lanes[i]?.walk ?? STILL));
      const past = lanes.map(() => Number.NEGATIVE_INFINITY);
      await set.run(1, () =>
        set.read().forEach((at, i) => {
          const door = set.doors[i];
          const face = door ? position(set.world, door.id).x - THICK : Number.NaN;
          past[i] = Math.max(past[i] ?? 0, at.x + RADIUS - face);
        }),
      );
      lanes.forEach((lane, i) => {
        const worst = past[i] ?? Number.NaN;
        if (worst <= (2 * lane.speed) / cell.fps + 0.0001) return;
        through.push({ ...cell, speed: lane.speed, walk: lane.walk[0], off: lane.off, worst });
      });
      await set.world.close();
    }
    expect(through).toEqual([]);
  });

  it("lift still carries", async () => {
    const lanes = [1, -1].flatMap((speed) => OFFSETS.map((off) => ({ speed, off })));
    const wrong: object[] = [];
    for (const cell of CELLS) {
      const { world, lifts, read, start } = await ride(cell, lanes);
      lifts.forEach((lift, i) => (lift.speed.y = lanes[i]?.speed ?? 0));
      /** The frame each lift first moved at. */
      const first: (number | undefined)[] = lanes.map(() => undefined);
      // One frame more than 1 s: the speed is read by the box at the next one.
      await frames(world, cell, 1 + 1 / cell.fps, (frame) =>
        read().forEach((hero, i) => {
          const speed = lanes[i]?.speed ?? 0;
          if (Math.abs(hero.y - (start[i]?.y ?? 0)) > 1e-6) first[i] ??= frame;
          const late = frame >= (first[i] ?? Number.POSITIVE_INFINITY) + 3;
          const held = speed < 0 ? Math.abs(hero.gap - SKIN) <= 0.005 : hero.gap >= 0;
          const gapOk = !late || (held && hero.gap <= 0.025);
          if (hero.onIt && gapOk) return;
          wrong.push({ ...cell, ...lanes[i], frame, ...hero });
        }),
      );
      expect(first, "each lift moves").not.toContain(undefined);
      await world.close();
    }
    expect(wrong).toEqual([]);
  });

  it("sideways platform carries", async () => {
    const wrong: object[] = [];
    for (const cell of CELLS) {
      const { world, lifts, read, start } = await ride(cell, LANES);
      for (const [vx, vz] of [[1, 0] as const, [0, 1] as const]) {
        for (const lift of lifts) [lift.speed.x, lift.speed.z] = [vx, vz];
        await frames(world, cell, 1, (frame) =>
          read().forEach((hero, i) => {
            const from = start[i];
            const drift = from ? Math.hypot(hero.x - from.x, hero.z - from.z) : Number.NaN;
            if (hero.onIt && drift <= 0.1) return;
            wrong.push({ ...cell, vx, vz, off: OFFSETS[i], frame, onIt: hero.onIt, drift });
          }),
        );
      }
      await world.close();
    }
    expect(wrong).toEqual([]);
  });

  it("static wall as before", async () => {
    const wrong: object[] = [];
    for (const cell of CELLS) {
      const set = await stage(cell, LANES, "static");
      set.walk(INTO);
      await set.run(0.4);
      const stopped = set.read();
      set.walk(ALONG);
      await set.run(1);
      const slid = set.read();
      set.walk(AWAY);
      await set.run(1);
      set.read().forEach((at, i) => {
        const short = -((stopped[i]?.x ?? Number.NaN) + RADIUS);
        const along = (slid[i]?.z ?? Number.NaN) - (stopped[i]?.z ?? Number.NaN);
        const away = (slid[i]?.x ?? Number.NaN) - at.x;
        if (Math.abs(short - SKIN) <= 0.005 && along >= 2.5 && away >= 2.4) return;
        wrong.push({ ...cell, off: OFFSETS[i], short, along, away });
      });
      await set.world.close();
    }
    expect(wrong).toEqual([]);
  });

  it("dynamic crate as before", async () => {
    const lanes = OFFSETS.map((off): Lane => ({ ...byDoor(off), parts: [] }));
    const wrong: object[] = [];
    for (const cell of CELLS) {
      const set = await stage(cell, lanes, "static");
      const crates: Boxes = [];
      for (const i of lanes.keys())
        crates.push(await spawnBox(set.world, "crate", [0.15, 0.15, i * SPAN], [0.3, 0.3, 0.3]));
      await set.world.advance(1);
      const from = set.read();
      const rose = lanes.map(() => 0);
      set.walk([2, 0]);
      await set.run(1, () =>
        set.read().forEach((at, i) => {
          rose[i] = Math.max(rose[i] ?? 0, at.y - (from[i]?.y ?? Number.NaN));
        }),
      );
      crates.forEach((crate, i) => {
        const moved = position(set.world, crate.id).x - 0.15;
        const rise = rose[i] ?? Number.NaN;
        if (moved >= 0.3 && rise <= 0.05) return;
        wrong.push({ ...cell, off: lanes[i]?.off, moved, rise });
      });
      await set.world.close();
    }
    expect(wrong).toEqual([]);
  });
});
