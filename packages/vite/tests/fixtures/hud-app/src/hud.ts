/** A small renderer of `#gwen/hud` made of `div`s: the tests read its elements. */
import { onCleanup } from "@gwenjs/core";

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
  box.style.cssText = `position:fixed;top:8px;${side}:${at};display:flex;flex-direction:${column};align-items:${align}`;
  boxes.set(corner, box);
  return box;
}

/** The text of each name, for the fault that takes a name for a key. */
const named = new Map<string, HTMLDivElement>();

export function useHudText(name: string, corner: Corner) {
  const held = fault === "same-name" ? named.get(name) : undefined;
  const div = held ?? boxOf(corner).appendChild(document.createElement("div"));
  named.set(name, div);
  div.dataset["name"] = name;
  // An empty text takes no place.
  const room = fault === "never-set" ? "min-height:20px" : "display:none";
  const ink = fault === "blank" ? ";color:transparent" : "";
  div.style.cssText = `white-space:pre;${room}${ink}`;
  onCleanup(() => {
    div.remove();
    named.delete(name);
  });
  // Two faults are seen only on a text that was on the screen.
  let painted = false;
  return {
    set(text: string): void {
      // The new text is dropped.
      if (fault === "set-again" && painted && text !== "") return;
      // The emptied text keeps its line.
      const kept = fault === "emptied" && painted && text === "";
      div.textContent = kept ? " " : text;
      div.style.display = text === "" && !kept ? "none" : "block";
      requestAnimationFrame(() => (painted = true));
    },
  };
}
