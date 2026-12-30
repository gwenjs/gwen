/** The page of the drawing cases, in the browser. It draws with the entry it is given. */
import {
  defineActor,
  defineActorPool,
  onStart,
  useActor,
  useActorPool,
  useTransform,
} from "#gwen/actor";
import { defineScene, onEnter, useScenes } from "#gwen/scene";
import { getCurrentScope } from "@gwenjs/kit";
import type { VisualEntry } from "@gwenjs/schema";
import { CASES, COVER, DRAWING_VIEWPORT, centreOf, type Actor } from "./drawing/cases.js";

/**
 * The modal scene that covers the page. The game defines the scene `drawing-cover` with its
 * options: `defineScene("drawing-cover", () => {}, drawingCover.options)`.
 */
export const drawingCover = defineScene(COVER, () => {}, { overlay: "modal" });

interface Placed {
  readonly actor: Actor;
  readonly centre: readonly [x: number, y: number];
}

/** Two display frames: what the engine and the renderer defer is done. */
const frames = (): Promise<void> =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

/**
 * The content of the main scene: it draws every case with `useBox`.
 *
 * @param visual - What `#gwen/visual` exports.
 */
export function drawingPage({ useBox }: VisualEntry): () => void {
  const Drawn = defineActor("drawing-case", ({ actor, centre }: Placed) => {
    const { at, turn = 0, scale = [1, 1], looks, state } = actor;
    if (at) {
      const transform = useTransform();
      const x = centre[0] + at[0] - DRAWING_VIEWPORT.width / 2;
      transform.setPosition(x, centre[1] + at[1] - DRAWING_VIEWPORT.height / 2);
      transform.rotateTo(turn);
      transform.scaleTo(...scale);
    }
    const made = looks.map(({ box, set }) => ({ handle: useBox(box), set }));
    for (const { handle, set } of made) if (set) handle.set(set);
    const scope = getCurrentScope();
    if (state === "sleep") onStart(() => scope?.pause());
  });
  // One place more than it acquires: a full pool prints a warning in the game.
  const Pooled = defineActorPool(Drawn, { size: 3 });
  const placed = CASES.flatMap(({ actors }, index) =>
    actors.map((actor): Placed => ({ actor, centre: centreOf(index) })),
  );

  return () => {
    const drawn = useActor(Drawn);
    const pool = useActorPool(Pooled);
    const scenes = useScenes();
    onEnter(() => {
      const pooled = placed.flatMap((each) => {
        const { state } = each.actor;
        if (state === "pool" || state === "modal-pool") return [{ state, id: pool.acquire(each) }];
        drawn.spawn(each);
        return [];
      });
      // A release waits for the end of a frame: `left` actors are still out once it is done.
      const release = async (wanted: Actor["state"], left: number): Promise<void> => {
        for (const { state, id } of pooled) if (state === wanted) pool.release(id);
        while (pool.stats().active > left) await frames();
        await frames();
      };
      const play = async (): Promise<void> => {
        await release("pool", 1);
        await scenes.push(COVER);
        await release("modal-pool", 0);
        // What `checkDrawing` waits for.
        Object.assign(globalThis, { __gwenDrawing: true });
      };
      void play();
    });
  };
}
