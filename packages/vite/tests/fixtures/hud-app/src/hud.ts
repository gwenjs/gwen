/** A small renderer of `#gwen/hud` made of `div`s: the tests read its elements. */
import { onCleanup, useEngine } from "@gwenjs/core";
import { getCurrentScope } from "@gwenjs/kit";
import type { GwenScopeState } from "@gwenjs/schema";

type Corner = "top-left" | "top-right";

/** The fault the page is asked to have, by `?fault=`. */
const fault = new URLSearchParams(location.search).get("fault");

const boxes = new Map<Corner, HTMLDivElement>();

/** The box of a corner, the first created on top. */
function boxOf(corner: Corner): HTMLDivElement {
  const found = boxes.get(corner);
  if (found) return found;
  const box = document.body.appendChild(document.createElement("div"));
  box.dataset["corner"] = corner;
  const side = corner === "top-left" ? "left" : "right";
  // In the other half of the screen.
  const at = fault === `corner-${side}` ? "500px" : "8px";
  const column = fault === `stack-${side}` ? "column-reverse" : "column";
  // The texts of the right corner end at the same edge: the first does not move.
  const align = side === "left" ? "flex-start" : "flex-end";
  // A click goes through: it reaches what is under the text.
  box.style.cssText = `position:fixed;top:8px;${side}:${at};display:flex;flex-direction:${column};align-items:${align};pointer-events:none`;
  boxes.set(corner, box);
  return box;
}

/** The text of each name, for the fault that takes a name for a key. */
const named = new Map<string, HTMLDivElement>();

/** The text of the owner that left, kept by the fault "leaves" until the next caller. */
let stale: HTMLDivElement | undefined;

export function useHudText(name: string, corner: Corner) {
  stale?.remove();
  const held = fault === "same-name" ? named.get(name) : undefined;
  const div = held ?? boxOf(corner).appendChild(document.createElement("div"));
  named.set(name, div);
  div.dataset["name"] = name;
  // An empty text takes no place.
  const room = fault === "never-set" ? "min-height:20px" : "display:none";
  // "owners": only the texts of the actors are seen.
  const unseen = fault === "blank" || (fault === "owners" && name.startsWith("in-"));
  const hit = fault === "click" ? ";pointer-events:auto" : "";
  const space = fault === "no-wrap" ? "pre-wrap" : "pre";
  div.style.cssText = `white-space:${space};${room}${unseen ? ";color:transparent" : ""}${hit}`;
  onCleanup(() => {
    if (fault === "leaves" && name === "leaver") stale = div;
    else div.remove();
    named.delete(name);
  });
  // What its text asks for, and whether its owner lets it show.
  let display = div.style.display;
  let away = false;
  const place = (): void => {
    div.style.display = away ? "none" : display;
  };
  const scope = getCurrentScope();
  scope?.onStateChange((state: GwenScopeState) => {
    // Hidden while its owner sleeps or waits in a pool. It stays under a modal scene.
    const gone =
      state === "dormant" || state === "asleep" || (fault === "modal" && state === "covered");
    if (fault === "pool" && name === "pooled") return;
    // "sleeps": the text of the sleeper keeps its place.
    if (fault === "sleeps" && name === "sleeper") {
      div.style.visibility = gone ? "hidden" : "";
      return;
    }
    away = gone;
    place();
  });
  if (fault === "viewports") {
    // The texts belong to the first viewport: they go with it.
    const viewports = useEngine().tryInject("viewportManager");
    const follow = (): void => {
      div.style.visibility = viewports?.get("main") ? "" : "hidden";
    };
    scope?.hook("viewport:add", follow);
    scope?.hook("viewport:remove", follow);
  }
  // Two faults are seen only on a text that was on the screen.
  let painted = false;
  return {
    set(text: string): void {
      // The new text is dropped.
      if (fault === "set-again" && painted && text !== "") return;
      // The emptied text keeps its line.
      const kept = fault === "emptied" && painted && text === "";
      let written = kept ? " " : text;
      if (fault === "spaces") written = written.replace(/ +/g, " ");
      if (fault === "newline") written = written.replaceAll("\n", " ");
      // "escaped": the text is put as markup.
      if (fault === "escaped") div.innerHTML = written;
      else div.textContent = written;
      display = text === "" && !kept ? "none" : "block";
      place();
      requestAnimationFrame(() => (painted = true));
    },
  };
}
