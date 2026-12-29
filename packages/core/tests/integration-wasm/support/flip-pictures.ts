/**
 * @file The pictures of an actor that flips, as a renderer reads them: `engine:render` and the
 * `transform:2d` / `transform:3d` readers. The actor runs and holds a sword, which holds a gem.
 * Real WASM, public API.
 */
import * as A from "../../../src/actor/index";
import type { EntityId } from "../../../src/types/entity.js";
import { createRealEngine, type RealEngineHandle } from "../harness.js";

/** Steps between two writes. */
const HOLD = 4;

type Triple = readonly [number, number, number];
type Dim = 2 | 3;

/** The local scale of the actor and of the sword, and a turn of the actor about z. 2D: x, y. */
interface Write {
  readonly hero: Triple;
  readonly sword?: Triple;
  readonly turn?: number;
}

const ONE: Triple = [1, 1, 1];
const SWORD: Triple = [20, 5, 2];
const GEM: Triple = [3, 0, 1];

const round = (n: number): number => Math.round(n * 100) / 100 + 0;
const times = (a: Triple, b: Triple): Triple => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
const plus = (a: Triple, b: Triple): Triple => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** One part drawn: its shape, then where it is from the actor. */
const part = (dim: Dim, shape: readonly number[], [x, y, z]: Triple): number[] =>
  [...shape, ...(dim === 2 ? [x, y] : [x, y, z])].map(round);

/** The picture of an actor at rest in the state of `write`. */
function still(dim: Dim, { hero, sword = ONE }: Write): string {
  const both = times(hero, sword);
  const at = times(hero, SWORD);
  const shape = ([x, y, z]: Triple): number[] => (dim === 2 ? [x, 0, 0, y] : [x, y, z, 0]);
  return JSON.stringify([
    part(dim, shape(hero), [0, 0, 0]),
    part(dim, shape(both), at),
    part(dim, shape(both), plus(at, times(both, GEM))),
  ]);
}

interface Part {
  place(x: number): void;
  scale(scale: Triple): void;
  turn(angle: number): void;
  /** What `world` gives, and what the reader gives: the same numbers. */
  world(): number[];
  read(): number[];
  /** The position and the shape drawn from `read()`. */
  draw(): { at: Triple; shape: number[] };
}

function part2D(
  handle: RealEngineHandle,
  id: EntityId,
  t: ReturnType<typeof A.useTransform>,
): Part {
  const reader = handle.engine.inject("transform:2d");
  const ref = reader.track(id);
  const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  const read = (): number[] =>
    reader.read(ref, out) ? [out.x, out.y, out.rotation, out.scaleX, out.scaleY] : [];
  return {
    place: (x) => t.setPosition(x, 0),
    scale: ([x, y]) => t.scaleTo(x, y),
    turn: (angle) => t.rotateTo(angle),
    world: () => {
      const { x, y, rotation, scaleX, scaleY } = t.world;
      return [x, y, rotation, scaleX, scaleY];
    },
    read,
    draw: () => {
      const [x = NaN, y = NaN, r = NaN, sx = NaN, sy = NaN] = read();
      const [cos, sin] = [Math.cos(r), Math.sin(r)];
      return { at: [x, y, 0], shape: [cos * sx, sin * sx, -sin * sy, cos * sy] };
    },
  };
}

function part3D(
  handle: RealEngineHandle,
  id: EntityId,
  t: ReturnType<typeof A.useTransform3D>,
): Part {
  const reader = handle.engine.inject("transform:3d");
  const ref = reader.track(id);
  const out = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, scaleX: 1, scaleY: 1, scaleZ: 1 };
  const all = (p: typeof out): number[] =>
    [p.x, p.y, p.z, p.qx, p.qy, p.qz, p.qw].concat(p.scaleX, p.scaleY, p.scaleZ);
  return {
    place: (x) => t.setPosition(x, 0, 0),
    scale: ([x, y, z]) => t.setScale(x, y, z),
    turn: (angle) => t.setRotation(0, 0, Math.sin(angle / 2), Math.cos(angle / 2)),
    world: () => all(t.world),
    read: () => (reader.read(ref, out) ? all(out) : []),
    draw: () => {
      if (!reader.read(ref, out)) return { at: [NaN, NaN, NaN], shape: [] };
      const shape = [out.scaleX, out.scaleY, out.scaleZ, Math.abs(out.qz)];
      return { at: [out.x, out.y, out.z], shape };
    },
  };
}

/** Spawns the actor, the sword under it and the gem under the sword. */
async function spawnParts(handle: RealEngineHandle, dim: Dim): Promise<[Part, Part, Part]> {
  const made: ((id: EntityId) => Part)[] = [];
  const Piece = A.defineActor(() => {
    if (dim === 2) {
      const t = A.useTransform();
      made.push((id) => part2D(handle, id, t));
    } else {
      const t = A.useTransform3D();
      made.push((id) => part3D(handle, id, t));
    }
  });
  await handle.engine.use(Piece._plugin);
  const spawn = ([x, y, z]: Triple, parent?: EntityId) => {
    const at: [number, number] | [number, number, number] = dim === 2 ? [x, y] : [x, y, z];
    const place = parent === undefined ? { at } : { at, parent: { entityId: parent } };
    const id = handle.engine.run(() => A.useActor(Piece).spawn(place));
    const build = made.at(-1);
    if (build === undefined) throw new Error("the factory did not run");
    return { id, piece: build(id) };
  };
  const hero = spawn([0, 0, 0]);
  const sword = spawn(SWORD, hero.id);
  const gem = spawn(GEM, sword.id);
  return [hero.piece, sword.piece, gem.piece];
}

/**
 * Films `writes`, one every `HOLD` steps, at `fps` pictures a second. The first frame is half a
 * frame long, so the renders fall between two steps at 60 too.
 */
async function film(dim: Dim, fps: number, writes: readonly Write[]) {
  const handle = await createRealEngine({ variant: "light", maxEntities: 16, physicsHz: 60 });
  try {
    const parts = await spawnParts(handle, dim);
    const [hero, sword] = parts;
    const pictures: string[] = [];
    // Per write, the first picture between two steps of the step that publishes it.
    const between: string[] = writes.map(() => "none");
    let step = 0;
    let worldIsReader = true;
    handle.engine.hooks.hook("engine:update", () => {
      step += 1;
      hero.place(step * 5);
      const write = step % HOLD === 0 ? writes[step / HOLD - 1] : undefined;
      if (write === undefined) return;
      hero.scale(write.hero);
      sword.scale(write.sword ?? ONE);
      if (write.turn !== undefined) hero.turn(write.turn);
    });
    handle.engine.hooks.hook("engine:render", (alpha: number) => {
      if (step < 2) return;
      const [x, y, z] = hero.draw().at;
      const picture = JSON.stringify(
        parts.map((piece) => {
          worldIsReader &&= JSON.stringify(piece.world()) === JSON.stringify(piece.read());
          const { at, shape } = piece.draw();
          return part(dim, shape, plus(at, [-x, -y, -z]));
        }),
      );
      if (picture !== pictures.at(-1)) pictures.push(picture);
      const index = (step - 1) / HOLD - 1;
      if (alpha > 0 && alpha < 1 && between[index] === "none") between[index] = picture;
    });
    await handle.advance(1, 0.5 / fps);
    while (step < HOLD * (writes.length + 1)) await handle.advance(1, 1 / fps);
    return { pictures, between, worldIsReader };
  } finally {
    await handle.dispose();
  }
}

/** A flip on x, the way back, y, both axes, then a sword that flips itself back. */
const FLIPS: readonly Write[] = [
  { hero: [-1, 1, 1] },
  { hero: ONE },
  { hero: [1, -1, 1] },
  { hero: [-1, 1, 1] },
  { hero: ONE, sword: [-1, 1, 1] },
  { hero: [-1, 1, 1] },
];

/** A flip is a cut: each picture is at rest, before or after. */
async function cuts(dim: Dim, fps: number) {
  const writes = dim === 2 ? FLIPS : [...FLIPS, { hero: [-1, 1, -1] } as const];
  const after = writes.map((write) => still(dim, write));
  return {
    seen: await film(dim, fps, writes),
    want: { pictures: [still(dim, { hero: ONE }), ...after], between: after, worldIsReader: true },
  };
}

/** To 0, from 0 and a half turn keep their blend: half-way between, at 60 pictures a second. */
async function blends(dim: Dim) {
  const writes = [{ hero: [0, 1, 1] }, { hero: ONE }, { hero: ONE, turn: Math.PI }] as const;
  const narrow = still(dim, { hero: [0.5, 1, 1] });
  // A quarter turn, the sword and the gem half-way through the actor.
  const turned = dim === 2 ? [0, -1, 1, 0] : [1, 1, 1, Math.SQRT1_2];
  const quarter = JSON.stringify(([0, 2, 3] as const).map((z) => part(dim, turned, [0, 0, z])));
  const { between, worldIsReader } = await film(dim, 60, writes);
  return {
    seen: { between, worldIsReader },
    want: { between: [narrow, narrow, quarter], worldIsReader: true },
  };
}

/** Every film: what it showed, and what it must show. */
export async function flipPictures() {
  const seen: Record<string, object> = {};
  const want: Record<string, object> = {};
  for (const dim of [2, 3] as const) {
    for (const fps of [60, 144, 240]) {
      const name = `${dim}D flips at ${fps}`;
      ({ seen: seen[name], want: want[name] } = await cuts(dim, fps));
    }
    const name = `${dim}D blends`;
    ({ seen: seen[name], want: want[name] } = await blends(dim));
  }
  return { seen, want };
}
