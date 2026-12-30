/** A small renderer of `#gwen/visual` made of `div`s. `?fault=` plants one fault in it. */
import { isEntityDormant, useEngine } from "@gwenjs/core";
import { useEntityId, useTransform } from "@gwenjs/core/actor";
import { getCurrentScope } from "@gwenjs/kit";
import type { BoxLook } from "@gwenjs/schema";

const fault = new URLSearchParams(location.search).get("fault");

interface Drawn {
  look: BoxLook;
  created: number;
  draw(z: number): void;
}

const looks: Drawn[] = [];
let created = 0;

function rank({ order = 0 }: BoxLook): number {
  if (fault === "order") return 0;
  return fault === "half-order" ? Math.trunc(order) : order;
}

function frame(): void {
  const sorted = looks.toSorted((a, b) => rank(a.look) - rank(b.look) || a.created - b.created);
  sorted.forEach((each, z) => each.draw(z));
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

export function useBox(look: BoxLook) {
  const engine = useEngine();
  const id = useEntityId();
  const scope = getCurrentScope();
  // Asked before `useTransform`, which gives one: did the game give this actor a transform?
  const placed = engine.tryInject("transform:2d")?.has(id) === true;
  const pose = useTransform();
  const div = document.body.appendChild(document.createElement("div"));
  let [released, asleep] = [false, false];
  // Once true, they stay true. `plain`: released while no modal scene covered the actor.
  let [slept, gone, plain] = [false, false, false];
  let copy: HTMLDivElement | undefined;
  const drawn: Drawn = {
    look,
    created: ++created,
    draw(z) {
      // Under a modal scene every scope is "covered": what it was before is kept.
      const covered = scope?.state === "covered";
      const pooled = isEntityDormant(engine, id);
      if (!covered) asleep = !pooled && scope?.state === "dormant";
      // The fault "modal-pool": what happens under a modal scene is never read.
      if (!(fault === "modal-pool" && covered)) released = pooled;
      slept ||= asleep;
      gone ||= pooled;
      plain ||= pooled && !covered;
      // Faults of an actor with no transform. "always" reads no state: once released, an actor
      // with a transform has no pose to read, so it stays undrawn.
      const seen = plain ? "bare-pool" : "bare-modal";
      const kept = !placed && (fault === "always" || fault === seen);
      const hidden = released && !kept && fault !== "pool";
      const dormant = asleep && fault !== "sleep" && fault !== "always";
      const awake = !hidden && !dormant && !(slept && fault === "wake");
      const { w, h, color, anchor, opacity = 1, visible = true, round = false } = drawn.look;
      const [ax, ay] = (fault === "anchor" ? undefined : anchor) ?? [0.5, 0.5];
      let { x, rotation, scaleX, scaleY } = pose.world;
      const { y } = pose.world;
      if (fault === "no-transform" && x === 0 && y === 0) x = 40;
      if (fault === "rotation") rotation = 0;
      if (fault === "tilt" && rotation !== 0) rotation += Math.PI / 36;
      if (fault === "scale") [scaleX, scaleY] = [1, 1];
      if (fault === "nudge") x += 0.5;
      if (fault === "shift") x += 2;
      const shown = awake && fault !== "blank" && (visible || fault === "visible");
      div.style.cssText = [
        "position:fixed;left:0;top:0;transform-origin:0 0",
        `width:${w}px;height:${h}px;background:${color};z-index:${z}`,
        `transform:translate(${innerWidth / 2 + x}px,${innerHeight / 2 + y}px)` +
          ` rotate(${rotation}rad) scale(${scaleX},${scaleY}) translate(${-ax * w}px,${-ay * h}px)`,
        `opacity:${fault === "opacity" ? 1 : opacity}`,
        `border-radius:${round && fault !== "round" ? "50%" : "0"}`,
        `visibility:${shown ? "visible" : "hidden"}`,
      ].join(";");
      if (fault === "twice" && gone) {
        copy ??= document.body.appendChild(document.createElement("div"));
        copy.style.cssText = div.style.cssText;
      }
    },
  };
  looks.push(drawn);
  return {
    set(change: Partial<BoxLook>): void {
      // A reused actor keeps the look of its first life.
      if (fault === "stale" && gone) return;
      const kept = fault === "size" ? { w: drawn.look.w, h: drawn.look.h } : {};
      drawn.look = { ...drawn.look, ...change, ...kept };
      if (fault === "equal-order") drawn.created = ++created;
    },
  };
}

export function useImage(): { set(): void } {
  return { set() {} };
}

export async function preloadImage(): Promise<void> {}
