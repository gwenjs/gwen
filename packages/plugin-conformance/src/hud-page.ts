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
  // The `set` calls after the first one, of the step on the screen.
  let later: (() => void)[] = [];
  // The texts of a step leave with its actor.
  const Shown = defineActor("hud-step", ({ texts }: { readonly texts: readonly Text[] }) => {
    later = texts.flatMap(({ corner, sets: [first, ...next], name }, at) => {
      const text = useHudText(name ?? `text-${at}`, corner);
      if (first !== undefined) text.set(first);
      return next.map((each) => () => text.set(each));
    });
  });

  return () => {
    const shown = useActor(Shown);
    onEnter(() => {
      const show = async (step: string): Promise<boolean> => {
        if (!isStep(step)) return false;
        shown.despawnAll();
        shown.spawn({ texts: STEPS[step] });
        // What is set again was on the screen first.
        await frames();
        for (const set of later) set();
        await frames();
        return true;
      };
      // Answers `false` for a name it does not know.
      Object.assign(globalThis, { __gwenHud: show });
    });
    onExit(() => shown.despawnAll());
  };
}
