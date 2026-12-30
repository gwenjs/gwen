/** A small renderer of `#gwen/hud` made of `div`s: the tests read its elements. */
import { onCleanup } from "@gwenjs/core";

type Corner = "top-left" | "top-right";

const boxes = new Map<Corner, HTMLDivElement>();

/** The box of a corner, the first created on top. */
function boxOf(corner: Corner): HTMLDivElement {
  const found = boxes.get(corner);
  if (found) return found;
  const box = document.body.appendChild(document.createElement("div"));
  box.dataset["corner"] = corner;
  const side = corner === "top-left" ? "left" : "right";
  box.style.cssText = `position:fixed;top:8px;${side}:8px;display:flex;flex-direction:column`;
  boxes.set(corner, box);
  return box;
}

export function useHudText(name: string, corner: Corner) {
  const div = boxOf(corner).appendChild(document.createElement("div"));
  div.dataset["name"] = name;
  // An empty text takes no place.
  div.style.cssText = "white-space:pre;display:none";
  onCleanup(() => div.remove());
  return {
    set(text: string): void {
      div.textContent = text;
      div.style.display = text === "" ? "none" : "block";
    },
  };
}
