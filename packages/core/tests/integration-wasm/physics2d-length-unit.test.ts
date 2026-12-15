import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import { isRecord } from "../../src/utils/guards.js";

/**
 * `physics_init(grav_x, grav_y, max_entities, length_unit?)` through the raw
 * physics2d glue. The plugin passes no unit yet, so it cannot reach this path.
 * Every call below is a real export of the real WASM.
 */

const STEP = 1 / 60;
const ALL_GROUPS = 0xffffffff;
const SLOT = 1;
const BODY_FIXED = 0;
const BODY_DYNAMIC = 1;
const INVALID_CODE = "PHYSICS2D:INVALID_LENGTH_UNIT";

type LengthUnitEngine = {
  free: () => void;
  physics_init: (
    gravX: number,
    gravY: number,
    maxEntities: number,
    lengthUnit?: number | null,
  ) => void;
  physics_add_rigid_body: (
    slot: number,
    x: number,
    y: number,
    bodyType: number,
    mass: number,
    gravityScale: number,
    linearDamping: number,
    angularDamping: number,
    vx: number,
    vy: number,
  ) => number;
  physics_add_ball_collider: (
    handle: number,
    radius: number,
    restitution: number,
    friction: number,
    isSensor: number,
    density: number,
    membership: number,
    filter: number,
  ) => void;
  physics_add_box_collider: (
    handle: number,
    hw: number,
    hh: number,
    restitution: number,
    friction: number,
    isSensor: number,
    density: number,
    membership: number,
    filter: number,
  ) => void;
  physics_apply_impulse: (slot: number, ix: number, iy: number) => void;
  physics_step: (delta: number) => void;
  physics_read_position: (slot: number) => boolean;
  physics_read_linear_velocity: (slot: number) => boolean;
  physics_get_read_scratch_ptr: () => number;
};

type EngineCtor = new (maxEntities: number) => LengthUnitEngine;

type Physics2dGlue = {
  Engine: EngineCtor;
  initSync: (input: { module: Uint8Array }) => unknown;
};

/** The linear memory each engine of the glue lives in, to view its read scratch. */
const memoryOf = new WeakMap<LengthUnitEngine, WebAssembly.Memory>();

function hasEngineMethods(proto: Record<string, unknown>): boolean {
  return (
    typeof proto.free === "function" &&
    typeof proto.physics_init === "function" &&
    typeof proto.physics_add_rigid_body === "function" &&
    typeof proto.physics_add_ball_collider === "function" &&
    typeof proto.physics_add_box_collider === "function" &&
    typeof proto.physics_apply_impulse === "function" &&
    typeof proto.physics_step === "function" &&
    typeof proto.physics_read_position === "function" &&
    typeof proto.physics_read_linear_velocity === "function" &&
    typeof proto.physics_get_read_scratch_ptr === "function"
  );
}

function isEngineCtor(value: unknown): value is EngineCtor {
  if (typeof value !== "function") return false;
  const proto: unknown = value.prototype;
  return isRecord(proto) && hasEngineMethods(proto);
}

function isGlue(value: unknown): value is Physics2dGlue {
  return isRecord(value) && isEngineCtor(value.Engine) && typeof value.initSync === "function";
}

function wasmBytes(): Uint8Array<ArrayBuffer> {
  const wasmPath = fileURLToPath(
    new URL("../../wasm/physics2d/gwen_core_bg.wasm", import.meta.url),
  );
  const file = readFileSync(wasmPath);
  const bytes = new Uint8Array(file.byteLength);
  bytes.set(file);
  return bytes;
}

function memoryExport(exports: unknown): WebAssembly.Memory {
  const memory: unknown = isRecord(exports) ? exports.memory : null;
  if (!(memory instanceof WebAssembly.Memory)) {
    throw new Error("physics2d glue has no memory export");
  }
  return memory;
}

async function loadGlue(): Promise<{ glue: Physics2dGlue; memory: WebAssembly.Memory }> {
  const jsPath = fileURLToPath(new URL("../../wasm/physics2d/gwen_core.js", import.meta.url));
  const loaded: unknown = await import(pathToFileURL(jsPath).href);
  if (!isGlue(loaded)) {
    throw new Error("physics2d glue is missing Engine");
  }
  return { glue: loaded, memory: memoryExport(loaded.initSync({ module: wasmBytes() })) };
}

async function withEngine<T>(run: (engine: LengthUnitEngine) => T | Promise<T>): Promise<T> {
  const { glue, memory } = await loadGlue();
  const engine = new glue.Engine(32);
  memoryOf.set(engine, memory);
  try {
    return await run(engine);
  } finally {
    engine.free();
  }
}

/** The three `f32` of the engine's read scratch, copied out of its linear memory. */
function scratchOf(engine: LengthUnitEngine): [number, number, number] {
  const memory = memoryOf.get(engine);
  if (memory === undefined) {
    throw new Error("engine was not opened by withEngine");
  }
  const view = new Float32Array(memory.buffer, engine.physics_get_read_scratch_ptr() >>> 0, 3);
  const [x = Number.NaN, y = Number.NaN, z = Number.NaN] = view;
  return [x, y, z];
}

/** `[x, y, rotation]` of the body in `SLOT`. */
function poseOf(engine: LengthUnitEngine): [number, number, number] {
  if (!engine.physics_read_position(SLOT)) {
    throw new Error(`slot ${SLOT} has no body`);
  }
  return scratchOf(engine);
}

/** `[vx, vy]` of the body in `SLOT`. */
function velocityOf(engine: LengthUnitEngine): [number, number] {
  if (!engine.physics_read_linear_velocity(SLOT)) {
    throw new Error(`slot ${SLOT} has no body`);
  }
  const [vx, vy] = scratchOf(engine);
  return [vx, vy];
}

function dynamicBall(engine: LengthUnitEngine, x: number, y: number, radius: number): number {
  const handle = engine.physics_add_rigid_body(SLOT, x, y, BODY_DYNAMIC, 1, 1, 0, 0, 0, 0);
  engine.physics_add_ball_collider(handle, radius, 0, 0.5, 0, 1, ALL_GROUPS, ALL_GROUPS);
  return handle;
}

/** A ball falls for `steps` steps and reports its y and vy. */
function fall(engine: LengthUnitEngine, radius: number, steps: number): { y: number; vy: number } {
  dynamicBall(engine, 0, 0, radius);
  for (let i = 0; i < steps; i++) engine.physics_step(STEP);
  return {
    y: poseOf(engine)[1],
    vy: velocityOf(engine)[1],
  };
}

/** A box of side `unit` resting on a ground; returns the first step from which its velocity stays exactly zero. */
function firstAtRestStep(engine: LengthUnitEngine, unit: number, steps: number): number {
  const ground = engine.physics_add_rigid_body(0, 0, -0.5 * unit, BODY_FIXED, 1, 0, 0, 0, 0, 0);
  engine.physics_add_box_collider(
    ground,
    20 * unit,
    0.5 * unit,
    0,
    0.5,
    0,
    1,
    ALL_GROUPS,
    ALL_GROUPS,
  );
  const box = engine.physics_add_rigid_body(SLOT, 0, 0.6 * unit, BODY_DYNAMIC, 1, 1, 0, 0, 0, 0);
  engine.physics_add_box_collider(
    box,
    0.5 * unit,
    0.5 * unit,
    0,
    0.5,
    0,
    1,
    ALL_GROUPS,
    ALL_GROUPS,
  );
  let rest = -1;
  for (let step = 1; step <= steps; step++) {
    engine.physics_step(STEP);
    const [vx, vy] = velocityOf(engine);
    if (vx === 0 && vy === 0) {
      if (rest < 0) rest = step;
    } else {
      rest = -1;
    }
  }
  return rest;
}

/** One impulse of `impulse` on a box of side `unit` with density 1 and no gravity; returns vx after one step. */
function impulseSpeed(engine: LengthUnitEngine, unit: number, impulse: number): number {
  const handle = engine.physics_add_rigid_body(SLOT, 0, 0, BODY_DYNAMIC, 1, 0, 0, 0, 0, 0);
  engine.physics_add_box_collider(
    handle,
    0.5 * unit,
    0.5 * unit,
    0,
    0,
    0,
    1,
    ALL_GROUPS,
    ALL_GROUPS,
  );
  engine.physics_apply_impulse(SLOT, impulse, 0);
  engine.physics_step(STEP);
  return velocityOf(engine)[0];
}

type Thrown = { code: unknown; message: unknown };

function thrown(run: () => unknown): Thrown {
  try {
    run();
  } catch (err: unknown) {
    if (!isRecord(err)) return { code: undefined, message: undefined };
    return { code: err.code, message: err.message };
  }
  return { code: undefined, message: undefined };
}

describe("physics2d length unit through the real WASM", () => {
  it("a body falls faster than 400 units per second at length_unit 50 and gravity 490.5", async () => {
    const vy = await withEngine((engine) => {
      engine.physics_init(0, -490.5, 32, 50);
      return fall(engine, 25, 60).vy;
    });
    expect(vy).toBeCloseTo(-490.5, 1);
  });

  it("a fall at length_unit 50 ends at 50 times the y of the same fall at length_unit 1", async () => {
    const metres = await withEngine((engine) => {
      engine.physics_init(0, -9.81, 32, 1);
      return fall(engine, 0.5, 60).y;
    });
    const units = await withEngine((engine) => {
      engine.physics_init(0, -490.5, 32, 50);
      return fall(engine, 25, 60).y;
    });
    expect(metres).toBeLessThan(0);
    expect(units / 50 / metres).toBeCloseTo(1, 4);
  });

  it("a 50-unit box at length_unit 50 stops moving on the same step as a 1-unit box at length_unit 1", async () => {
    const metres = await withEngine((engine) => {
      engine.physics_init(0, -9.81, 32, 1);
      return firstAtRestStep(engine, 1, 300);
    });
    const units = await withEngine((engine) => {
      engine.physics_init(0, -490.5, 32, 50);
      return firstAtRestStep(engine, 50, 300);
    });
    expect(metres).toBeGreaterThan(0);
    expect(metres).toBeLessThan(300);
    expect(units).toBe(metres);
  });

  it("an impulse of 50 gives a 50-unit box at length_unit 50 50 times the speed of a 1-unit box at length_unit 1", async () => {
    const metres = await withEngine((engine) => {
      engine.physics_init(0, 0, 32, 1);
      return impulseSpeed(engine, 1, 1);
    });
    const units = await withEngine((engine) => {
      engine.physics_init(0, 0, 32, 50);
      return impulseSpeed(engine, 50, 50);
    });
    expect(metres).toBeGreaterThan(0);
    expect(units / (50 * metres)).toBeCloseTo(1, 2);
  });

  it("the default speed cap at length_unit 50 is 20000 units per second", async () => {
    const vx = await withEngine((engine) => {
      engine.physics_init(0, 0, 32, 50);
      engine.physics_add_rigid_body(SLOT, 0, 0, BODY_DYNAMIC, 1, 0, 0, 0, 30000, 0);
      engine.physics_step(STEP);
      return velocityOf(engine)[0];
    });
    expect(vx).toBeCloseTo(20000, 0);
  });

  it("two engines with length_unit 1 and 50 keep their own scale", async () => {
    await withEngine(async (metres) => {
      await withEngine((units) => {
        metres.physics_init(0, -490.5, 32, 1);
        units.physics_init(0, -490.5, 32, 50);
        const slow = fall(metres, 25, 60).vy;
        const fast = fall(units, 25, 60).vy;
        expect(slow).toBeCloseTo(-400, 1);
        expect(fast).toBeCloseTo(-490.5, 1);
      });
    });
  });

  it("a second physics_init sets the length unit again and no argument gives 1", async () => {
    const speeds = await withEngine((engine) => {
      engine.physics_init(0, -490.5, 32, 50);
      engine.physics_init(0, -490.5, 32);
      const withoutArgument = fall(engine, 25, 60).vy;
      engine.physics_init(0, -490.5, 32, null);
      const withNull = fall(engine, 25, 60).vy;
      engine.physics_init(0, -490.5, 32, 50);
      const again = fall(engine, 25, 60).vy;
      return { withoutArgument, withNull, again };
    });
    expect(speeds.withoutArgument).toBeCloseTo(-400, 1);
    expect(speeds.withNull).toBeCloseTo(-400, 1);
    expect(speeds.again).toBeCloseTo(-490.5, 1);
  });

  const REFUSED: Array<[string, number]> = [
    ["0", 0],
    ["-1", -1],
    ["NaN", Number.NaN],
    ["inf", Number.POSITIVE_INFINITY],
    ["-inf", Number.NEGATIVE_INFINITY],
  ];

  it.each(REFUSED)(
    "length_unit %s throws PHYSICS2D:INVALID_LENGTH_UNIT and keeps the previous world",
    async (label, value) => {
      const outcome = await withEngine((engine) => {
        engine.physics_init(0, 0, 32, 50);
        engine.physics_add_rigid_body(SLOT, 0, 0, BODY_DYNAMIC, 1, 0, 0, 0, 0, 0);
        const error = thrown(() => engine.physics_init(0, 0, 32, value));
        return { error, position: poseOf(engine) };
      });
      expect(outcome.error.code).toBe(INVALID_CODE);
      expect(outcome.error.message).toBe(
        `physics2d length unit is ${label}; it must be finite and greater than 0`,
      );
      expect(outcome.position).toEqual([0, 0, 0]);
    },
  );
});
