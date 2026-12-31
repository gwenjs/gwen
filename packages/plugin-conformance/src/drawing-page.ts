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
import { onEnter, useOwnerScene, useScenes } from "#gwen/scene";
import { getCurrentScope } from "@gwenjs/kit";
import { CoreErrorCodes, type HexColor, type VisualEntry } from "@gwenjs/schema";
import { CASES, DRAWING_VIEWPORT, centreOf, type Actor } from "./drawing/cases.js";
import { PICTURES } from "./drawing/pictures.js";

/** The modal scene that covers the page. The game defines it, with `{ overlay: "modal" }`. */
const COVER = "drawing-cover";
/** The scene under the page, which sleeps. The game defines it, with `{ keepAlive: true }`. */
const UNDER = "drawing-under";
/** The calls of `drawingPage`: the page and the scene under it each make one. */
let calls = 0;

interface Placed {
  readonly actor: Actor;
  readonly centre: readonly [x: number, y: number];
}

/** Two display frames: what the engine and the renderer defer is done. */
const frames = (): Promise<void> =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

/** `replace` of a scene that the game does not have. Any other error is that of a scene that failed. */
const isUnknownScene = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === CoreErrorCodes.SCENE_UNKNOWN;

/**
 * The content of the main scene and of the scene "drawing-under": together they draw every case
 * with `useBox` and `useImage`. Each tells by its name which part it plays.
 *
 * @param visual - What `#gwen/visual` exports.
 */
export function drawingPage({ useBox, useImage, preloadImage }: VisualEntry): () => void {
  // Set by the actor that sleeps, then wakes.
  let wake: (() => void) | undefined;
  // The `set` calls of the looks that were on the screen first.
  const later: (() => void)[] = [];
  // Two definitions of one actor name are refused.
  const Drawn = defineActor(`drawing-case-${++calls}`, ({ actor, centre }: Placed) => {
    const { at, turn = 0, scale = [1, 1], looks, state, again } = actor;
    const transform = at && useTransform();
    const place = ([x, y]: readonly [number, number]): void => {
      const left = centre[0] + x - DRAWING_VIEWPORT.width / 2;
      transform?.setPosition(left, centre[1] + y - DRAWING_VIEWPORT.height / 2);
    };
    if (at) place(at);
    transform?.rotateTo(turn);
    transform?.scaleTo(...scale);
    const recolour: ((color: HexColor) => void)[] = [];
    const sets = looks.map((look) => {
      if (look.image) {
        const handle = useImage(look.image);
        const change = look.later;
        if (change) later.push(() => handle.set(change));
        return () => look.set && handle.set(look.set);
      }
      const handle = useBox(look.box);
      const change = look.later;
      if (change) later.push(() => handle.set(change));
      recolour.push((color) => handle.set({ color }));
      return () => look.set && handle.set(look.set);
    });
    for (const set of sets) set();
    const scope = getCurrentScope();
    if (state === "sleep" || state === "woke") onStart(() => scope?.pause());
    if (state === "woke") wake = () => scope?.resume();
    if (again) {
      onReset(() => {
        place(again.at);
        for (const paint of recolour) paint(again.color);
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
    const scenes = useScenes();
    if (useOwnerScene() === UNDER) {
      onEnter((_, { from, fresh }) => {
        // Woken: the page failed to enter over it. Pushed again, it would fail and wake in a loop.
        if (!fresh) return;
        for (const each of placed) if (each.actor.state === "under") drawn.spawn(each);
        // Its look is on the screen first. Then the page is pushed over it, and it sleeps.
        if (from !== null) void frames().then(() => scenes.push(from));
      });
      return;
    }
    const pool = useActorPool(Pooled);
    onEnter((_, { from }) => {
      // The page first gives its place to the scene under it, which pushes it again.
      if (!scenes.sleeping.includes(UNDER)) {
        const missing = (): void => void Object.assign(globalThis, { __gwenDrawing: "under" });
        // In the history, that scene entered and does not sleep. From it but not there, it failed to
        // enter and the page is back: the page stays not ready.
        if (scenes.history.includes(UNDER)) missing();
        else if (from !== UNDER) {
          void frames().then(() =>
            scenes.replace(UNDER).catch((error: unknown) => {
              if (!isUnknownScene(error)) throw error;
              missing();
            }),
          );
        }
        return;
      }
      const loaded = Promise.all(PICTURES.map((picture) => preloadImage(picture)));
      const pooled = placed.flatMap((each) => {
        const { state } = each.actor;
        if (state === "under") return [];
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
        // Left as is, `checkDrawing` says that the pictures did not load.
        Object.assign(globalThis, { __gwenDrawing: "pictures" });
        await loaded;
        await frames();
        // Every look was on the screen, the pictures with their file loaded.
        // Emptied: the main scene entered again has other looks.
        for (const set of later.splice(0)) set();
        await frames();
        // What `checkDrawing` waits for.
        Object.assign(globalThis, { __gwenDrawing: true });
      };
      void play();
    });
  };
}
