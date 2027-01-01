/** The page of the backdrop steps, in the browser. It draws with the entry it is given. */
import { defineActor, useActor } from "#gwen/actor";
import { onEnter, onExit } from "#gwen/scene";
import { onAfterUpdate } from "#gwen/system";
import { getCurrentScope, tryUseEngine } from "@gwenjs/kit";
import type { BackdropEntry, CameraState } from "@gwenjs/schema";
import { SHEET, isStep, layerOf, shotOf, type Step } from "./backdrop/steps.js";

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
  // The backdrop of a step leaves with its actor. Its camera is then no longer written.
  const Shown = defineActor("backdrop-step", ({ step, done }: Run) => {
    const cameras = tryUseEngine()?.inject("cameraManager");
    const camera = cameraOf(step);
    const { parallax, repeat } = shotOf(step);
    const look = { image: SHEET, pixelated: true };
    if (step.startsWith("scenery-")) useScenery(repeat ? { ...look, repeat } : look);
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
    const scene = getCurrentScope();
    const shown = useActor(Shown);
    // A scene that has left spawns no actor.
    let left = false;
    const show = async (step: string): Promise<boolean> => {
      if (left || !isStep(step)) return false;
      shown.despawnAll();
      const ran = await new Promise<boolean>((done) => {
        scene?.run(() => shown.spawn({ step, done }));
      });
      if (!ran) return false;
      await frames();
      return true;
    };
    // The calls run one after the other: a step is shown until it has its answer.
    let last: Promise<unknown> = Promise.resolve();
    onEnter(() => {
      Object.assign(globalThis, {
        __gwenBackdrop: (step: string) => {
          const answer = last.then(() => show(step));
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
