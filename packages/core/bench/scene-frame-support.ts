/**
 * Measure of the scene frame gate: the same frames with and without a scene.
 *
 * Both cases run `systems` systems and `actors` actors, each with one `onUpdate` that counts a call.
 * The scene case starts them with `startScenes`. The no-scene case uses `engine.use(system)`,
 * `engine.use(actor._plugin)` and `useActor(actor).spawn()`. A round runs both cases in one process,
 * and the order of the two flips every round.
 */
import { defineActor, definePrefab, useActor } from "../src/actor/index.js";
import { startScenes } from "../src/bootstrap.js";
import { createEngine } from "../src/node.js";
import { CoreErrorCodes } from "../src/errors.generated.js";
import { defineScene, onEnter, useSystem } from "../src/scene/index.js";
import { defineSystem, onUpdate } from "../src/system/index.js";
import { GwenError } from "@gwenjs/schema";

export type FrameEngine = Awaited<ReturnType<typeof createEngine>>;

/** The frames of one case. */
export const FRAMES = 4000;
/** Rounds the harness runs before the counted ones, so both cases are warm. */
const WARMUP_ROUNDS = 1;
/** Counted rounds of the gate. The old-router measure below used the same count. */
export const GATE_ROUNDS = 15;

export interface FrameShape {
  readonly systems: number;
  readonly actors: number;
}

/** The two shapes of the gate. */
export const SHAPE: FrameShape = { systems: 20, actors: 100 };
export const FLOOR_SHAPE: FrameShape = { systems: 0, actors: 0 };

export interface FrameRun {
  /** Milliseconds of the {@link FRAMES} frames. */
  readonly ms: number;
  /** `onUpdate` calls the frames made. */
  readonly calls: number;
}

export interface FrameRound {
  readonly scene: FrameRun;
  readonly plain: FrameRun;
  /** `scene.ms / plain.ms`. */
  readonly ratio: number;
}

export interface MeasureOptions {
  /** Every engine a round creates is pushed here before anything can throw. */
  readonly engines?: FrameEngine[];
  /** The scene `onEnter` throws `round boom`. */
  readonly enterThrows?: boolean;
}

export interface FrameMeasure {
  readonly rounds: readonly FrameRound[];
  /** Median of the ratios of the counted rounds. */
  readonly median: number;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const low = sorted[mid - 1] ?? 0;
  const high = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? high : (low + high) / 2;
}

async function timeFrames(engine: FrameEngine, counter: { calls: number }): Promise<FrameRun> {
  await engine.startExternal();
  const started = performance.now();
  for (let frame = 0; frame < FRAMES; frame += 1) await engine.advance(1 / 60);
  return { ms: performance.now() - started, calls: counter.calls };
}

/** Run one case. The engine is stopped when this returns or rejects. */
async function runCase(
  kind: "scene" | "plain",
  shape: FrameShape,
  options: MeasureOptions,
): Promise<FrameRun> {
  const counter = { calls: 0 };
  const systems = Array.from({ length: shape.systems }, (_, index) =>
    defineSystem(`SceneFrameSystem${index}`, () => {
      onUpdate(() => {
        counter.calls += 1;
      });
    }),
  );
  const Actor = defineActor("SceneFrameActor", definePrefab([]), () => {
    onUpdate(() => {
      counter.calls += 1;
    });
    return {};
  });
  const engine = await createEngine({ maxEntities: Math.max(shape.actors, 1) + 16 });
  options.engines?.push(engine);
  try {
    if (kind === "scene") {
      const Frame = defineScene("SceneFrame", () => {
        for (const system of systems) useSystem(system());
        const actors = useActor(Actor);
        onEnter(() => {
          if (options.enterThrows === true) {
            throw new GwenError(CoreErrorCodes.PLUGIN_SETUP_ERROR, "round boom");
          }
          for (let index = 0; index < shape.actors; index += 1) actors.spawn();
        });
      });
      await startScenes(engine, (registry) => registry.register(Frame), "SceneFrame");
    } else {
      for (const system of systems) await engine.use(system());
      await engine.use(Actor._plugin);
      engine.run(() => {
        const actors = useActor(Actor);
        for (let index = 0; index < shape.actors; index += 1) actors.spawn();
      });
    }
    return await timeFrames(engine, counter);
  } finally {
    if (engine.state !== "stopped") await engine.stop();
  }
}

/**
 * Run `rounds` counted rounds of `shape`, after {@link WARMUP_ROUNDS} warm one. The ratio of a round
 * is `scene ms / plain ms`. Rejects with the error of a failed round, after every engine is stopped.
 */
export async function measureRounds(
  shape: FrameShape,
  rounds: number,
  options: MeasureOptions = {},
): Promise<FrameMeasure> {
  const counted: FrameRound[] = [];
  for (let round = -WARMUP_ROUNDS; round < rounds; round += 1) {
    const sceneFirst = round % 2 === 0;
    let scene: FrameRun;
    let plain: FrameRun;
    if (sceneFirst) {
      scene = await runCase("scene", shape, options);
      plain = await runCase("plain", shape, options);
    } else {
      plain = await runCase("plain", shape, options);
      scene = await runCase("scene", shape, options);
    }
    if (round >= 0) counted.push({ scene, plain, ratio: scene.ms / plain.ms });
  }
  return { rounds: counted, median: median(counted.map((entry) => entry.ratio)) };
}

/**
 * The old-router measure `MAX` comes from. One-off bench on `309151e7d`, the parent of the switch to
 * `startScenes`, with the same shapes and the same {@link GATE_ROUNDS} per run. The scene case there is
 * the old generated entry: the scene bridge plugin, the scene factory run by hand, then the `scene:enter`
 * hook. Each of the `runs` runs is one process and gives one median ratio. `ratio` is the mean of the
 * run medians. `band` is the highest run median minus the lowest.
 * `floor` is the same measure of the {@link FLOOR_SHAPE}. It is reported, not gated: the final tree
 * measured 1.0635 against 1.0101 here, a fixed cost of the `startScenes` path.
 */
export const OLD_ROUTER = {
  commit: "309151e7d",
  runs: 20,
  scene: { ratio: 0.9972, band: 0.0382 },
  floor: { ratio: 1.0101, band: 0.0566 },
} as const;

/** Highest median ratio of the {@link SHAPE} rounds: `OLD_ROUTER.scene.ratio + OLD_ROUTER.scene.band`. Never raised. */
export const MAX = 1.0354;
