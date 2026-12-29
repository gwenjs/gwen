/**
 * @file Development check of the render host: a root that holds layers and has no size draws
 * nothing, and nothing else says so. Production builds never call it.
 */

import type { GwenPluginEngine } from "@gwenjs/schema";

/**
 * How long a root stays empty, on screen, before the warning. A stylesheet still loading or a
 * script of the page gives the size within the first moments: 2 s covers a slow one, and the
 * blank page is still in front of the developer when the message comes.
 */
const WAIT_MS = 2000;
/** The most one picture adds to the wait: a time with no picture (hidden tab, stall) is not waited. */
const MAX_STEP_MS = 100;

/** The roots that had their warning, for every engine of the page. */
const warned = new WeakSet<Element>();

/**
 * Look at `root` after each picture of `engine`, until it has a size or had its warning.
 * A hidden root and a root with no layer are waited for, not given up. `engine.stop()`
 * removes the hooks with the other hooks of the render host.
 */
export function watchRootSize(engine: GwenPluginEngine, root: HTMLElement): void {
  let waited = 0;
  // The real time since the last picture. The engine gives it pass by pass, and a picture of a
  // fixed-step loop can follow several passes, or none: it is read at each pass, not at the picture.
  let sincePicture = 0;
  const unhookPass = engine.hooks.hook("engine:tick", () => {
    sincePicture += engine.time.realDeltaTime * 1000;
  });
  const unhookPicture = engine.hooks.hook("engine:render", () => {
    const step = Math.min(sincePicture, MAX_STEP_MS);
    sincePicture = 0;
    const { clientWidth: width, clientHeight: height } = root;
    if ((width === 0 || height === 0) && !warned.has(root)) {
      // Not on screen (hidden tab, `display: none`, not in the document), or nothing to draw.
      const shown = root.checkVisibility?.() ?? root.getClientRects().length > 0;
      if (root.ownerDocument.hidden || !shown || !hasLayer(root)) {
        waited = 0;
        return;
      }
      waited += step;
      if (waited < WAIT_MS) return;
      warned.add(root);
      engine.logger.child("renderer-core").warn(messageOf(root, width, height));
    }
    unhookPass();
    unhookPicture();
  });
}

function hasLayer(root: Element): boolean {
  for (const child of root.children) if (child.hasAttribute("data-gwen-layer")) return true;
  return false;
}

/** The warning of `root`, with the CSS that gives a size to each side that is 0. */
function messageOf(root: HTMLElement, width: number, height: number): string {
  const body = root === root.ownerDocument.body;
  const name = body
    ? "body"
    : root.id !== ""
      ? `#${root.id}`
      : [root.localName, ...root.classList].join(".");
  const sides = [...(width === 0 ? ["width"] : []), ...(height === 0 ? ["height"] : [])];
  // An inline size wins over any rule of a style sheet: the declarations then go on the element.
  const inline = sides.some((side) => root.style.getPropertyValue(side) !== "");
  // `100%` of a parent with no size is 0. It holds for `body` only in the rule that sizes `html`
  // too. The other elements take the size of the window.
  const shared = body && !inline;
  const rules = sides.map((side) => {
    if (shared) return `${side}: 100%`;
    return side === "width" ? "width: 100dvw" : "height: 100dvh";
  });
  // A width and a height do nothing on an inline element, as a custom element is by default.
  if (!body && getComputedStyle(root).display === "inline") rules.unshift("display: block");
  if (body) rules.push("margin: 0");
  const css = rules.join("; ");
  let advice = `Add these declarations to that element:\n${css}\n`;
  if (shared) advice = `Add this CSS:\nhtml, body { ${css} }\n`;
  else if (!inline && root.id !== "") {
    advice = `Add this CSS:\n#${CSS.escape(root.id)} { ${css} }\n`;
  }
  const zero = sides.map((side) => `a ${side}`).join(" and ");
  return `[RENDERER:ROOT_NO_SIZE] The root ${name} has ${zero} of 0: its layers draw nothing. ${advice}`;
}
