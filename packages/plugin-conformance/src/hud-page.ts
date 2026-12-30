/** The page of the HUD steps, in the browser. It writes with the entry it is given. */
import { defineActor, useActor } from "#gwen/actor";
import { onEnter, onExit } from "#gwen/scene";
import type { HudEntry } from "@gwenjs/schema";
import { STEPS, isStep, type Text } from "./hud/steps.js";

/** Two display frames: what the engine and the renderer defer is done. */
const frames = (): Promise<void> =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

/**
 * The content of the main scene: it shows one step at a time, asked by name.
 *
 * @param hud - What `#gwen/hud` exports.
 */
export function hudPage({ useHudText }: HudEntry): () => void {
  // The `set` calls after the first one, of the step on the screen: the second values, then the
  // third ones, and so on.
  let later: (() => void)[][] = [];
  // The texts of a step leave with its actor.
  const Shown = defineActor("hud-step", ({ texts }: { readonly texts: readonly Text[] }) => {
    later = [];
    texts.forEach(({ corner, sets: [first, ...next], name }, at) => {
      const text = useHudText(name ?? `text-${at}`, corner);
      if (first !== undefined) text.set(first);
      next.forEach((each, round) => (later[round] ??= []).push(() => text.set(each)));
    });
  });

  return () => {
    const shown = useActor(Shown);
    onEnter(() => {
      const play = async (step: string): Promise<boolean> => {
        if (!isStep(step)) return false;
        shown.despawnAll();
        shown.spawn({ texts: STEPS[step] });
        // Each value was on the screen before the next one.
        await frames();
        for (const round of later) {
          for (const set of round) set();
          await frames();
        }
        return true;
      };
      // The calls run one after the other: a step is shown until it has its answer, even when the
      // next one is asked before. The answer is `false` for a name the page does not know.
      let last: Promise<unknown> = Promise.resolve();
      const show = (step: string): Promise<boolean> => {
        const answer = last.then(() => play(step));
        // A step that fails does not hold the next ones.
        last = answer.catch(() => undefined);
        return answer;
      };
      Object.assign(globalThis, { __gwenHud: show });
    });
    onExit(() => shown.despawnAll());
  };
}
