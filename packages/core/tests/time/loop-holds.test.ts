import { afterEach, describe, expect, it, vi } from "vitest";

import { createEngine } from "../../src/node";
import type { GwenEngine } from "../../src/index";
import { activateTestWasm } from "../helpers/activate-test-wasm";
import { createRealEngine } from "../integration-wasm/harness";
import { entityIndex } from "../../src/types/entity";
import { readInterpolatedTransform2D, transformPairOf } from "../../src/engine/transform-pair";

// (func (export "gwen_plugin_api_version") (result i32) (i32.const 2001000))
const MINIMAL_WASM = Uint8Array.from(
  Buffer.from(
    "0061736d010000000105016000017f03020100071b01176777656e5f706c7567696e5f6170695f76657273696f6e00000a0901070041e890fa000b",
    "hex",
  ),
);

/** What one `engine:update` call read. */
interface Pass {
  readonly dt: number;
  readonly real: number;
  readonly scale: number;
  readonly engineDt: number;
}

/** Every pass and every render alpha of one engine, in call order. */
interface Watch {
  readonly passes: Pass[];
  readonly alphas: number[];
  /** Calls of the `step` of the module loaded by {@link addModule}. */
  steps: number;
}

const opened: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.resetModules();
  for (const engine of opened.splice(0)) {
    await engine.stop();
  }
});

/** Four decimals: the precision of the contract values. */
function r4(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

/** Three decimals. */
function r3(value: number): number {
  return Math.round(value * 1e3) / 1e3;
}

async function open(physicsHz: number): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 16, physicsHz });
  opened.push(engine);
  await engine.startExternal();
  return engine;
}

function watch(engine: GwenEngine): Watch {
  const seen: Watch = { passes: [], alphas: [], steps: 0 };
  engine.hooks.hook("engine:update", (dt) => {
    seen.passes.push({
      dt,
      real: engine.time.realDeltaTime,
      scale: engine.time.timeScale,
      engineDt: engine.time.deltaTime,
    });
  });
  engine.hooks.hook("engine:render", (alpha) => {
    seen.alphas.push(alpha);
  });
  return seen;
}

/** Loads a module whose `step` counts its calls into `seen.steps`. */
async function addModule(engine: GwenEngine, seen: Watch): Promise<void> {
  activateTestWasm(engine);
  vi.stubGlobal("fetch", () =>
    Promise.resolve(new Response(MINIMAL_WASM.slice(), { status: 200 })),
  );
  await engine.loadWasmModule({
    name: "counter",
    url: "http://x/counter.wasm",
    step: () => {
      seen.steps += 1;
    },
  });
}

/** One `advance` per entry. Returns the passes each of them gave. */
async function frames(
  engine: GwenEngine,
  seen: Watch,
  seconds: readonly number[],
): Promise<Pass[][]> {
  const out: Pass[][] = [];
  for (const dt of seconds) {
    const from = seen.passes.length;
    await engine.advance(dt);
    out.push(seen.passes.slice(from));
  }
  return out;
}

function same(count: number, dt: number): number[] {
  return Array.from({ length: count }, () => dt);
}

describe("the loop under a simulation hold", () => {
  it("variable step: dt and real dt before, during and after a hold", async () => {
    const engine = await open(0);
    const seen = watch(engine);
    engine.time.timeScale = 0.5;

    await engine.advance(1 / 60);
    const release = engine.time.holdSimulation("menu");
    await engine.advance(1 / 60);
    const heldDeltaTime = engine.deltaTime;
    release();
    await engine.advance(1 / 60);

    expect(seen.passes.map((p) => [r4(p.dt), r4(p.real), p.engineDt === p.dt])).toEqual([
      [0.0083, 0.0167, true],
      [0, 0.0167, true],
      [0.0083, 0.0167, true],
    ]);
    expect(heldDeltaTime).toBe(0);
    expect(seen.passes.map((p) => p.scale)).toEqual([0.5, 0.5, 0.5]);
    expect(engine.time.timeScale).toBe(0.5);
  });

  it("slow motion comes back after a hold", async () => {
    const engine = await open(0);
    const seen = watch(engine);
    engine.time.timeScale = 0.25;

    const release = engine.time.holdSimulation("menu");
    await engine.advance(1 / 60);
    release();
    await engine.advance(1 / 60);

    expect(seen.passes.map((p) => r4(p.dt))).toEqual([0, 0.0042]);
    expect(engine.time.timeScale).toBe(0.25);
  });

  it("a hold gives no module step, one pass per frame and a constant alpha", async () => {
    const variable = await open(0);
    const variableSeen = watch(variable);
    await addModule(variable, variableSeen);
    variable.time.holdSimulation("menu");
    await frames(variable, variableSeen, same(3, 1 / 60));
    expect(variableSeen.steps).toBe(0);

    const fixed = await open(60);
    const fixedSeen = watch(fixed);
    await addModule(fixed, fixedSeen);
    await frames(fixed, fixedSeen, same(6, 1 / 144));
    const stepsBefore = fixedSeen.steps;
    const alphasBefore = fixedSeen.alphas.length;
    fixed.time.holdSimulation("menu");
    const held = await frames(fixed, fixedSeen, same(6, 1 / 144));

    expect(stepsBefore).toBe(2);
    expect(held.map((passes) => passes.length)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(held.flat().filter((pass) => pass.dt > 0)).toEqual([]);
    expect(fixedSeen.steps).toBe(stepsBefore);
    expect(fixedSeen.alphas.slice(alphasBefore).map(r4)).toEqual(same(6, 0.5));
  });

  it("a long frame under a hold gives no burst after release", async () => {
    const engine = await open(60);
    const seen = watch(engine);
    const release = engine.time.holdSimulation("menu");

    const heldFrames = await frames(engine, seen, [10, 10]);
    expect(heldFrames.map((passes) => passes.length)).toEqual([1, 1]);
    expect(heldFrames.flat().map((pass) => pass.dt)).toEqual([0, 0]);
    expect(heldFrames.flat().map((pass) => pass.real)).toEqual([0.1, 0.1]);
    release();

    const other = await open(60);
    const otherSeen = watch(other);
    const otherRelease = other.time.holdSimulation("menu");
    await other.advance(2);
    otherRelease();
    const after = await frames(other, otherSeen, same(3, 1 / 60));
    expect(after.map((passes) => passes.filter((pass) => pass.dt > 0).length)).toEqual([1, 1, 1]);
  });

  it("the state is the same after a hold of 60 or 600 frames", async () => {
    for (const physicsHz of [0, 60]) {
      for (const holdFrames of [60, 600]) {
        const engine = await open(physicsHz);
        let x = 0;
        engine.hooks.hook("engine:update", (dt) => {
          x += dt * 100;
        });
        const reads: number[] = [];

        await frames(engine, watch(engine), same(10, 1 / 60));
        reads.push(r3(x));
        const release = engine.time.holdSimulation("menu");
        await frames(engine, watch(engine), same(holdFrames, 1 / 60));
        release();
        await frames(engine, watch(engine), same(10, 1 / 60));
        reads.push(r3(x));

        expect(reads, `physicsHz ${physicsHz}, hold ${holdFrames}`).toEqual([16.667, 33.333]);
      }
    }
  });

  it("a timeScale change in a frame applies at the next frame", async () => {
    for (const physicsHz of [0, 60]) {
      const engine = await open(physicsHz);
      const first: number[] = [];
      const second: number[] = [];
      let frame = 0;
      engine.hooks.hook("engine:before-update", () => {
        frame += 1;
      });
      engine.hooks.hook("engine:update", (dt) => {
        first.push(dt);
        if (frame === 3) engine.time.timeScale = 0.5;
      });
      engine.hooks.hook("engine:update", (dt) => {
        second.push(dt);
      });
      const seen = watch(engine);

      await frames(engine, seen, same(5, 1 / 60));

      const dts = [...first, ...second].map(r4).sort((a, b) => b - a);
      expect(dts, `physicsHz ${physicsHz}`).toEqual([...same(6, 0.0167), ...same(4, 0.0083)]);
      expect(seen.passes.map((p) => r4(p.real))).toEqual(same(5, 0.0167));
      expect([...first, ...second].length).toBe(10);
    }
  });

  it("real dt is capped, finite and ignores timeScale", async () => {
    const engine = await open(0);
    const seen = watch(engine);
    const inputs = [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 0.1, 0.2];

    for (const timeScale of [0, 0.5, 2]) {
      engine.time.timeScale = timeScale;
      await frames(engine, seen, inputs);
    }
    engine.time.timeScale = 1000;
    const big = await frames(engine, seen, [0.05]);

    const reals = seen.passes.slice(0, 18).map((p) => r4(p.real));
    expect(reals).toEqual([0, 1, 2].flatMap(() => [0, 0, 0, 0, 0.1, 0.1]));
    const invalid = seen.passes.slice(0, 18).filter((_, i) => i % 6 >= 1 && i % 6 <= 3);
    expect(invalid.map((p) => p.dt)).toEqual(same(9, 0));
    expect(big.flat().map((p) => r4(p.dt))).toEqual([5]);
  });

  it("fixed step gives the real time of a frame to its first step", async () => {
    const engine = await open(60);
    const seen = watch(engine);
    const six = await frames(engine, seen, same(6, 1 / 144));

    expect(six.map((passes) => passes.length)).toEqual([0, 0, 1, 0, 1, 0]);
    expect(seen.passes.map((p) => r4(p.real))).toEqual([0.0208, 0.0139]);

    const other = await open(60);
    const otherSeen = watch(other);
    await other.advance(0.04);
    expect(otherSeen.passes.map((p) => r4(p.real))).toEqual([0.04, 0]);
  });

  it("with the simulationHold flag off a hold changes nothing", async () => {
    vi.stubGlobal("__GWEN_SIM_HOLD__", false);
    vi.resetModules();
    const { createEngine: createOff } = await import("../../src/node");
    const engine = await createOff({ maxEntities: 16 });
    opened.push(engine);
    await engine.startExternal();
    const seen = watch(engine);
    engine.time.timeScale = 0.5;
    engine.time.holdSimulation("menu");

    await engine.advance(1 / 60);

    expect(engine.time.simulationPaused).toBe(true);
    expect(seen.passes.map((p) => [r4(p.dt), r4(p.real)])).toEqual([[0.0083, 0.0167]]);
  });

  it("a held pass keeps the interpolated pose of the frame before the hold", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 60 });
    try {
      const wasm = handle.bridge.engine();
      const slot = entityIndex(handle.engine.createEntity());
      wasm.add_entity_transform(slot, 0, 0, 0, 1, 1);
      const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
      const poses: number[] = [];
      handle.engine.hooks.hook("engine:update", (dt) => {
        if (dt > 0) wasm.translate_entity(slot, 1, 0);
      });
      handle.engine.hooks.hook("engine:render", (alpha) => {
        const pair = transformPairOf(handle.engine);
        const ok = pair !== null && readInterpolatedTransform2D(pair, slot, alpha, out);
        poses.push(ok ? out.x : Number.NaN);
      });

      await handle.advance(5, 1 / 120);
      const before = poses.slice();
      handle.engine.time.holdSimulation("menu");
      await handle.advance(3, 1 / 120);

      expect(before.map(r4)).toEqual([0, 0, 0, 0, 0.5]);
      expect(poses.slice(before.length).map(r4)).toEqual([0.5, 0.5, 0.5]);
    } finally {
      await handle.dispose();
    }
  });
});
