/** The page of the HUD steps, in the browser. It writes with the entry it is given. */
import { defineActor, defineActorPool, useActor, useActorPool } from "#gwen/actor";
import { onEnter, onExit, useScenes, useSystem } from "#gwen/scene";
import { defineSystem } from "#gwen/system";
import { getCurrentScope, tryUseEngine } from "@gwenjs/kit";
import {
  CoreErrorCodes,
  type EntityId,
  type HudEntry,
  type IGwenScope,
  type ViewportRegion,
} from "@gwenjs/schema";
import { FIRST, NEXT, STEPS, isStep, type Text } from "./hud/steps.js";

/** The modal scene that covers the page. The game defines it, with `{ overlay: "modal" }`. */
const COVER = "hud-cover";

/** Two display frames: what the engine and the renderer defer is done. */
const frames = (): Promise<void> =>
  new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

/** `push` of a scene that the game does not have. Any other error is that of a scene that failed. */
const isUnknownScene = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === CoreErrorCodes.SCENE_UNKNOWN;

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
  // The owner that a step makes leave, sleep or wait in its pool.
  let sleeper: IGwenScope | null = null;
  const Owner = defineActor("hud-owner", ({ name }: { readonly name: string }) => {
    sleeper = getCurrentScope();
    useHudText(name, "top-left").set(NEXT);
  });
  const Pooled = defineActorPool(Owner, { size: 2 });
  let inSystem: ReturnType<HudEntry["useHudText"]> | undefined;
  const Stays = defineSystem("hud-texts", () => {
    inSystem = useHudText("in-system", "top-left");
  });

  return () => {
    const engine = tryUseEngine();
    const scene = getCurrentScope();
    const scenes = useScenes();
    useSystem(Stays());
    const inScene = useHudText("in-scene", "top-left");
    const shown = useActor(Shown);
    const owner = useActor(Owner);
    const pool = useActorPool(Pooled);
    let filled: typeof inSystem;
    // The viewports of the game, while a step has other ones.
    let before: ReadonlyMap<string, ViewportRegion> | undefined;

    /** Takes back what the step on the screen did. */
    const clear = async (): Promise<void> => {
      if (scenes.stack.includes(COVER)) await scenes.close(COVER);
      const viewports = engine?.tryInject("viewportManager");
      if (before && viewports) {
        for (const id of viewports.getAll().keys()) {
          if (!before.has(id)) viewports.remove(id);
        }
        for (const [id, region] of before) viewports.set(id, region);
        before = undefined;
      }
      filled?.set("");
      filled = undefined;
      shown.despawnAll();
      owner.despawnAll();
      pool.destroyAll();
    };
    /** Two viewports side by side: the first of the game, and one more. */
    const split = (): string | undefined => {
      // `inject` rejects the step when no plugin gives the viewports.
      const viewports = engine?.inject("viewportManager");
      if (!viewports) return undefined;
      before = new Map([...viewports.getAll()].map(([id, { region }]) => [id, region]));
      const [first = "main"] = before.keys();
      viewports.set(first, { x: 0, y: 0, width: 0.5, height: 1 });
      viewports.set("hud-split", { x: 0.5, y: 0, width: 0.5, height: 1 });
      return first;
    };
    /** A release waits for the end of a frame. */
    const release = async (member: EntityId): Promise<void> => {
      pool.release(member);
      while (pool.stats().active > 0) await frames();
    };

    onEnter(() => {
      const play = async (step: string): Promise<boolean | "no-cover"> => {
        if (!isStep(step)) return false;
        await clear();
        // The actors are born in the scene, so that a modal scene over it covers them.
        const member = scene?.run(() => {
          // Asked before the texts of the step: its text is above them.
          if (step === "left-gone") owner.spawn({ name: "leaver" });
          if (step === "asleep" || step === "woken") owner.spawn({ name: "sleeper" });
          const pooled = step === "released" || step === "reused";
          const acquired = pooled ? pool.acquire({ name: "pooled" }) : undefined;
          shown.spawn({ texts: STEPS[step] });
          return acquired;
        });
        filled = step === "system" ? inSystem : step === "scene" ? inScene : undefined;
        filled?.set(FIRST);
        const first = step === "split" || step === "split-gone" ? split() : undefined;
        // Each value was on the screen before the next one.
        await frames();
        for (const round of later) {
          for (const set of round) set();
          await frames();
        }
        // Then what happens to the owner of a text, or to the screen.
        if (step === "left-gone") owner.despawnAll();
        if (step === "asleep" || step === "woken") sleeper?.pause();
        if (step === "woken") {
          await frames();
          sleeper?.resume();
        }
        if (member !== undefined) await release(member);
        if (step === "reused") pool.acquire({ name: "pooled" });
        if (step === "split-gone" && first !== undefined) {
          engine?.inject("viewportManager").remove(first);
        }
        if (step === "covered") {
          try {
            await scenes.push(COVER);
          } catch (error) {
            if (!isUnknownScene(error)) throw error;
            return "no-cover";
          }
        }
        await frames();
        return true;
      };
      /** Whether the same thing is hit at this point once the text of the step is gone. */
      const under = async (x: number, y: number): Promise<boolean> => {
        const hit = document.elementFromPoint(x, y);
        shown.despawnAll();
        await frames();
        return hit === document.elementFromPoint(x, y);
      };
      // The calls run one after the other: a step is shown until it has its answer, even when the
      // next one is asked before. The answer is `false` for a name the page does not know.
      let last: Promise<unknown> = Promise.resolve();
      const queued = <T>(call: () => Promise<T>): Promise<T> => {
        const answer = last.then(call);
        // A step that fails does not hold the next ones.
        last = answer.catch(() => undefined);
        return answer;
      };
      Object.assign(globalThis, {
        __gwenHud: (step: string) => queued(() => play(step)),
        __gwenHudUnder: (x: number, y: number) => queued(() => under(x, y)),
      });
    });
    onExit(() => shown.despawnAll());
  };
}
