/** The page of the drawing cases, in the browser. It draws with the entry it is given. */
import {
  defineActor,
  defineActorPool,
  onReset,
  onStart,
  useActor,
  useActorPool,
  useTransform,
} from "#gwen/actor";
import { onEnter, useScenes } from "#gwen/scene";
import { getCurrentScope } from "@gwenjs/kit";
import type { VisualEntry } from "@gwenjs/schema";
import { CASES, DRAWING_VIEWPORT, centreOf, type Actor } from "./drawing/cases.js";

/** The modal scene that covers the page. The game defines it, with `{ overlay: "modal" }`. */
const COVER = "drawing-cover";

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
  // Set by the actor that sleeps, then wakes.
  let wake: (() => void) | undefined;
  const Drawn = defineActor("drawing-case", ({ actor, centre }: Placed) => {
    const { at, turn = 0, scale = [1, 1], looks, state, again } = actor;
    const transform = at && useTransform();
    const place = ([x, y]: readonly [number, number]): void => {
      const left = centre[0] + x - DRAWING_VIEWPORT.width / 2;
      transform?.setPosition(left, centre[1] + y - DRAWING_VIEWPORT.height / 2);
    };
    if (at) place(at);
    transform?.rotateTo(turn);
    transform?.scaleTo(...scale);
    const made = looks.map(({ box, set }) => ({ handle: useBox(box), set }));
    for (const { handle, set } of made) if (set) handle.set(set);
    const scope = getCurrentScope();
    if (state === "sleep" || state === "woke") onStart(() => scope?.pause());
    if (state === "woke") wake = () => scope?.resume();
    if (again) {
      onReset(() => {
        place(again.at);
        for (const { handle } of made) handle.set({ color: again.color });
      });
    }
  });
  // Five are acquired, and a pool that is 80 % full prints a warning in the game.
  const Pooled = defineActorPool(Drawn, { size: 7 });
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
        if (state === "pool" || state === "modal-pool" || state === "reused") {
          return [{ each, state, id: pool.acquire(each) }];
        }
        drawn.spawn(each);
        return [];
      });
      // A release waits for the end of a frame: `left` actors are still out once it is done.
      const release = async (wanted: Actor["state"]): Promise<void> => {
        const out = pooled.filter(({ state }) => state === wanted);
        const left = pool.stats().active - out.length;
        for (const { id } of out) pool.release(id);
        while (pool.stats().active > left) await frames();
        await frames();
      };
      const play = async (): Promise<void> => {
        await release("pool");
        // It slept for the frames of this release.
        wake?.();
        // Released alone and last, its slot is the next one that the pool gives.
        await release("reused");
        for (const { each, state } of pooled) if (state === "reused") pool.acquire(each);
        await frames();
        await scenes.push(COVER);
        await release("modal-pool");
        // What `checkDrawing` waits for.
        Object.assign(globalThis, { __gwenDrawing: true });
      };
      void play();
    });
  };
}
