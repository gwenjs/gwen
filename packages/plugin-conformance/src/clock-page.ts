/** The page of the clock cases, in the browser. It plays a clip with the function it is given. */
import { defineActor, useActor } from "#gwen/actor";
import { onEnter, onExit } from "#gwen/scene";
import { onUpdate } from "#gwen/system";
import { getCurrentScope, tryUseEngine } from "@gwenjs/kit";
import { CASES, SHEET, STEPS, type ClockSheet } from "./clock/sheet.js";

export type { ClockSheet };

/** Two display frames: what the engine and the renderer defer is done. */
const frames = (): Promise<void> =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

interface Run {
  readonly target: number;
  readonly done: (seconds: number) => void;
}

/**
 * The content of the main scene: it runs one case at a time, asked by name.
 *
 * @param play - Draws `sheet` on the actor and plays its clip in game time. It is called in the
 * factory of an actor, as `useSprite` is.
 */
export function clockPage(play: (sheet: ClockSheet, clip: "run") => unknown): () => void {
  const Clock = defineActor("clock", ({ target, done }: Run) => {
    const engine = tryUseEngine();
    play(SHEET, "run");
    let [seconds, steps] = [0, 0];
    // Registered after the clip of `play`: the clip has got each step that is counted here.
    onUpdate((dt) => {
      seconds += dt;
      steps++;
      if (!engine || seconds < target) return;
      engine.time.timeScale = 0;
      // The steps left in this display still run at the speed of the case: they are counted too.
      if (dt === 0 && steps >= STEPS) done(seconds);
    });
  });

  return () => {
    const engine = tryUseEngine();
    const scene = getCurrentScope();
    const clock = useActor(Clock);
    /** The game time of case `name`, 0 for "none", or `false` for a name the page does not know. */
    const show = async (name: string): Promise<number | false> => {
      const found = CASES.find((each) => each.name === name);
      if (!found && name !== "none") return false;
      clock.despawnAll();
      let seconds = 0;
      if (found && engine) {
        // The actor is born in the task that sets the speed: its first step has that speed.
        engine.time.timeScale = found.speed;
        seconds = await new Promise<number>((done) => {
          scene?.run(() => clock.spawn({ target: found.target, done }));
        });
      }
      // The renderer draws the last cell, or takes the sprite away.
      await frames();
      return seconds;
    };
    onEnter(() => {
      Object.assign(globalThis, { __gwenClock: show });
    });
    onExit(() => clock.despawnAll());
  };
}
