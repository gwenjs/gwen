/** The page of the backdrop steps, in the browser. It draws with the entry it is given. */
import { defineActor, defineActorPool, useActor, useActorPool, useTransform } from "#gwen/actor";
import { onEnter, onExit, useScenes } from "#gwen/scene";
import { onAfterUpdate } from "#gwen/system";
import { getCurrentScope, tryUseEngine } from "@gwenjs/kit";
import type { BackdropEntry, CameraState, IGwenScope, TilesLook } from "@gwenjs/schema";
import { PLAYS, SHEET, isStep, layerOf, shotOf, type Step } from "./backdrop/steps.js";

/** Two display frames: what the engine and the renderer defer is done. */
const frames = (): Promise<void> =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

const cameraOf = (step: Step): CameraState => {
  const { x, y, zoom, turn } = shotOf(step);
  return {
    worldTransform: { position: { x, y, z: 0 }, rotation: { x: 0, y: 0, z: turn } },
    projection: { type: "orthographic", zoom, near: -1, far: 1 },
    viewportId: "main",
    active: true,
    priority: 0,
  };
};

/** A map of 64 by 64 pixels, all of one tile, its top left corner at (`x`, `y`). */
const mapOf = (tile: number, x: number, y: number): TilesLook => ({
  image: SHEET,
  pixelated: true,
  at: [x, y],
  grid: { tiles: Array.from({ length: 16 }, () => tile), mapWidthTiles: 4, mapHeightTiles: 4 },
});

/** What happens between two screenshots of an `owner-*` step. */
type Act = () => unknown;

interface Run {
  readonly step: Step;
  /** `false` when the actor leaves before its second step. */
  readonly done: (shown: boolean) => void;
}

/**
 * The content of the main scene: it shows one step at a time, asked by name.
 *
 * @param backdrop - What `#gwen/backdrop` exports.
 */
export function backdropPage({ useTiles, useScenery }: BackdropEntry): () => void {
  // The owner that a step makes leave, sleep or wait in its pool.
  let owner: IGwenScope | null = null;
  const Owner = defineActor("backdrop-owner", ({ make }: { readonly make: () => void }) => {
    owner = getCurrentScope();
    make();
  });
  const Pooled = defineActorPool(Owner, { size: 2 });
  // The backdrop of a step leaves with its actor. Its camera is then no longer written.
  const Shown = defineActor("backdrop-step", ({ step, done }: Run) => {
    const cameras = tryUseEngine()?.inject("cameraManager");
    const camera = cameraOf(step);
    const { parallax, repeat } = shotOf(step);
    const look = { image: SHEET, pixelated: true };
    // The backdrops of an `owner-*` step are those of `stage`: this map stays beside them.
    if (PLAYS[step]) useTiles(mapOf(3, -32, -200));
    else if (step.startsWith("scenery-")) useScenery(repeat ? { ...look, repeat } : look);
    else useTiles({ ...look, ...layerOf(step), ...(parallax && { parallax }) });
    let updates = 0;
    onAfterUpdate(() => {
      cameras?.set("main", camera);
      // A renderer blends the camera of the last two steps of the game: both have this one.
      if (++updates === 2) done(true);
    });
    // Last, so that a factory that throws rejects the step. After `done(true)` it does nothing.
    getCurrentScope()?.onCleanup(() => done(false));
  });

  return () => {
    const engine = tryUseEngine();
    const scene = getCurrentScope();
    const shown = useActor(Shown);
    const owners = useActor(Owner);
    const pool = useActorPool(Pooled);
    const scenes = useScenes();
    /** A map and a scenery, of one owner. */
    const owned = (): void => {
      // The scenery first: a renderer that repeats it does not cover the maps.
      useScenery({ image: SHEET, pixelated: true, at: [-32, 40] });
      useTiles(mapOf(2, -32, -32));
    };
    /** Makes what an `owner-*` step shows, and answers what happens after its screenshots. */
    const stage = (step: Step): readonly Act[] => {
      if (step === "owner-left") {
        owners.spawn({ make: owned });
        return [() => owners.despawnAll()];
      }
      if (step === "owner-asleep") {
        owners.spawn({ make: owned });
        return [() => owner?.pause(), () => owner?.resume()];
      }
      if (step === "owner-pooled") {
        const member = pool.acquire({ make: owned });
        // A release waits for the end of a frame.
        const release = async (): Promise<void> => {
          pool.release(member);
          while (pool.stats().active > 0) await frames();
        };
        return [release, () => pool.acquire({ make: owned })];
      }
      if (step === "owner-moved") {
        let move: Act | undefined;
        const make = (): void => {
          const transform = useTransform();
          move = async () => {
            transform.setPosition(200, 100);
            // Nothing is to change: a screenshot taken too soon would not see a backdrop move.
            await frames();
          };
          owned();
        };
        owners.spawn({ make });
        return [() => move?.()];
      }
      // `owner-scene`: made by the scene itself, which then leaves and enters again.
      engine?.run(() => scene?.run(owned));
      const name = scenes.current;
      return name === null ? [] : [() => scenes.replace(name)];
    };
    // A scene that has left spawns no actor.
    let left = false;
    // The step on the screen, and what can happen to it.
    let onScreen: Step | undefined;
    let acts: readonly Act[] = [];
    const show = async (step: string, phase = 0): Promise<boolean> => {
      if (left || !isStep(step)) return false;
      if (phase !== 0) {
        // No act either for a phase that is not whole, or below 0.
        const act = step === onScreen ? acts[phase - 1] : undefined;
        if (!act) return false;
        await act();
        await frames();
        return true;
      }
      onScreen = undefined;
      shown.despawnAll();
      owners.despawnAll();
      pool.destroyAll();
      const ran = await new Promise<boolean>((done) => {
        scene?.run(() => {
          // The owner first: the map of the page is made after its backdrops.
          acts = PLAYS[step] ? stage(step) : [];
          shown.spawn({ step, done });
        });
      });
      if (!ran) return false;
      onScreen = step;
      await frames();
      return true;
    };
    // The calls run one after the other: a step is shown until it has its answer.
    let last: Promise<unknown> = Promise.resolve();
    onEnter(() => {
      Object.assign(globalThis, {
        __gwenBackdrop: (step: string, phase?: number) => {
          const answer = last.then(() => show(step, phase));
          // A step that fails does not hold the next ones.
          last = answer.catch(() => undefined);
          return answer;
        },
      });
    });
    onExit(() => {
      left = true;
      shown.despawnAll();
    });
  };
}
