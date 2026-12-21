/**
 * What a render reads right after a pool reuse moved the node in `onReset`, through the public
 * readers `transform:2d` / `transform:3d`, at every `engine:render`, for a display as fast as, or
 * faster than, the fixed step. Each sample after the acquire is classed:
 *   new     at the new pose (the goal)
 *   old     at the previous life's pose
 *   between strictly between old and new: an interpolation across the reuse
 *   origin  at 0,0
 *   none    read() returned false
 * The acquire runs in `engine:update`, like a game. Real WASM, public API, dev and prod engines.
 */
import { describe, expect, it } from "vitest";

import type { EntityId, TransformSample2D, TransformSample3D } from "@gwenjs/schema";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onReset,
  useActorPool,
  useTransform,
  useTransform3D,
} from "../../src/actor/index.js";
import { defineComponent, Types } from "../../src/index.js";
import { createRealEngine } from "./harness.js";

const Tag = defineComponent({ name: "SnapTag", schema: { v: Types.u32 }, defaults: { v: 0 } });
const prefab = definePrefab([{ def: Tag, defaults: { v: 1 } }]);

interface Spot {
  readonly x: number;
  readonly y: number;
}

type Klass = "new" | "old" | "between" | "origin" | "none";
const OLD: Spot = { x: 100, y: 100 };
const NEW: Spot = { x: 500, y: 300 };
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;

function classify(ok: boolean, x: number, y: number): Klass {
  if (!ok) return "none";
  if (near(x, NEW.x) && near(y, NEW.y)) return "new";
  if (near(x, OLD.x) && near(y, OLD.y)) return "old";
  if (near(x, 0) && near(y, 0)) return "origin";
  return "between";
}

function mover(dim: 2 | 3, name: string) {
  return defineActor(name, prefab, (spot: Spot) => {
    if (dim === 2) {
      const t = useTransform();
      t.setPosition(spot.x, spot.y);
      onReset((next: Spot) => t.setPosition(next.x, next.y));
    } else {
      const t = useTransform3D();
      t.setPosition(spot.x, spot.y, 0);
      onReset((next: Spot) => t.setPosition(next.x, next.y, 0));
    }
  });
}

interface Run {
  readonly counts: Record<Klass, number>;
  readonly firstNew: number;
}

interface Rates {
  readonly hz: number;
  readonly dt: number;
}

/** Acquire at OLD, release at frame 6, re-acquire at NEW at frame 12, sample every render after. */
async function run(
  dim: 2 | 3,
  rates: Rates,
  debug: boolean,
  variant: "light" | "physics2d" = "light",
): Promise<Run> {
  const handle = await createRealEngine({
    variant,
    maxEntities: 32,
    physicsHz: rates.hz,
    debug,
  });
  try {
    const { engine } = handle;
    const A = mover(dim, `snap-${variant}-${dim}-${rates.hz}-${Math.round(1 / rates.dt)}-${debug}`);
    await engine.use(A._plugin);
    const Pool = defineActorPool(A, { size: 1 });
    await engine.use(Pool.plugin);
    const pool = engine.run(() => useActorPool(Pool));
    const first: EntityId = pool.acquire(OLD);
    const r2 = dim === 2 ? engine.inject("transform:2d") : undefined;
    const r3 = dim === 3 ? engine.inject("transform:3d") : undefined;
    const ref2 = r2?.track(first);
    const ref3 = r3?.track(first);
    const s2: TransformSample2D = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    const s3: TransformSample3D = {
      x: 0,
      y: 0,
      z: 0,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
    };
    let frame = 0;
    let released = false;
    let acquired = false;
    const samples: Klass[] = [];
    engine.hooks.hook("engine:update", () => {
      if (!released && frame >= 6) {
        pool.release(first);
        released = true;
      }
      if (!acquired && frame >= 12) {
        if (pool.acquire(NEW) !== first) throw new Error("pool did not reuse the slot");
        acquired = true;
      }
    });
    engine.hooks.hook("engine:render", () => {
      frame += 1;
      if (!acquired) return;
      if (r2 && ref2) samples.push(classify(r2.read(ref2, s2), s2.x, s2.y));
      else if (r3 && ref3) samples.push(classify(r3.read(ref3, s3), s3.x, s3.y));
    });
    await handle.advance(60, rates.dt);
    const counts: Record<Klass, number> = { new: 0, old: 0, between: 0, origin: 0, none: 0 };
    for (const k of samples) counts[k] += 1;
    return { counts, firstNew: samples.indexOf("new") };
  } finally {
    await handle.dispose();
  }
}

/** Per engine flavour: no render sample but the new pose, from the first one. */
async function onlyNewPose(dim: 2 | 3, rates: Rates, variant: "light" | "physics2d" = "light") {
  const seen: Record<
    string,
    { old: number; between: number; origin: number; none: number; firstNew: number }
  > = {};
  for (const debug of [true, false]) {
    const r = await run(dim, rates, debug, variant);
    seen[debug ? "dev" : "prod"] = {
      old: r.counts.old,
      between: r.counts.between,
      origin: r.counts.origin,
      none: r.counts.none,
      firstNew: r.firstNew,
    };
  }
  const clean = { old: 0, between: 0, origin: 0, none: 0, firstNew: 0 };
  expect(seen).toEqual({ dev: clean, prod: clean });
}

const R60_60: Rates = { hz: 60, dt: 1 / 60 };
const R60_120: Rates = { hz: 60, dt: 1 / 120 };
const R60_144: Rates = { hz: 60, dt: 1 / 144 };
const R30_144: Rates = { hz: 30, dt: 1 / 144 };

describe("pool reuse history snap", () => {
  it("T2D 60/60: new pose only", async () => {
    await onlyNewPose(2, R60_60);
  });
  it("T2D 60/120: new pose only", async () => {
    await onlyNewPose(2, R60_120);
  });
  it("T2D 60/144: new pose only", async () => {
    await onlyNewPose(2, R60_144);
  });
  it("T2D 30/144: new pose only", async () => {
    await onlyNewPose(2, R30_144);
  });
  it("T3D 60/60: new pose only", async () => {
    await onlyNewPose(3, R60_60);
  });
  it("T3D 60/120: new pose only", async () => {
    await onlyNewPose(3, R60_120);
  });
  it("T3D 60/144: new pose only", async () => {
    await onlyNewPose(3, R60_144);
  });
  it("T3D 30/144: new pose only", async () => {
    await onlyNewPose(3, R30_144);
  });
  it("physics2d variant: a 2D reuse renders the new pose", async () => {
    await onlyNewPose(2, R60_144, "physics2d");
  });
});
