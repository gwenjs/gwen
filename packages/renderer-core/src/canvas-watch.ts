/**
 * @file Says when the browser has emptied the canvases of a page. One canvas of one pixel, the witness,
 * serves every watch.
 */

/** One who is told when the browser has emptied the canvases. */
export interface CanvasWatch {
  /** No more calls. The last one to stop gives the witness back. */
  stop(): void;
}

interface Witness {
  /** Its context is gone and has not returned. */
  lost: boolean;
  /** Stops listening and gives the context back. */
  drop(): void;
}

const watches = new Set<{ readonly onEmptied: () => void }>();
/** The last one made is at the end. The others have not returned yet: they are heard still. */
let witnesses: Witness[] = [];
/** A lost one was made again, and none has returned since. */
let remade = false;
let telling = false;

/** In a signal, the witness stays until every watch is told. */
function giveBack(): void {
  if (telling || watches.size > 0) return;
  for (const witness of witnesses) witness.drop();
  witnesses = [];
}

/** `witness` is back: the canvases are empty and the browser can draw again. */
function returned(witness: Witness): void {
  for (const other of witnesses) if (other !== witness) other.drop();
  witnesses = [witness];
  witness.lost = remade = false;
  telling = true;
  try {
    // Those of now: one who is made in a signal hears the next one.
    for (const watch of Array.from(watches)) {
      if (!watches.has(watch)) continue;
      try {
        watch.onEmptied();
      } catch (error) {
        // With no `reportError`, thrown later: never swallowed.
        if (typeof reportError === "function") reportError(error);
        else
          queueMicrotask(() => {
            throw error;
          });
      }
    }
  } finally {
    telling = false;
    giveBack();
  }
}

/** A browser that says when a 2D context is lost: drawn on, or it is not told. */
function flatWitness(canvas: HTMLCanvasElement): Witness | undefined {
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const draw = (): void => context.fillRect?.(0, 0, 1, 1);
  // No `preventDefault` on `contextlost`: a 2D context would not return.
  const back = (): void => {
    draw();
    returned(witness);
  };
  const witness: Witness = {
    lost: false,
    drop() {
      canvas.removeEventListener("contextrestored", back);
      canvas.width = 0;
    },
  };
  canvas.addEventListener("contextrestored", back);
  draw();
  return witness;
}

/** The other browsers say it for WebGL only. */
function webglWitness(canvas: HTMLCanvasElement): Witness | undefined {
  const context = canvas.getContext("webgl");
  if (!context) return undefined;
  // Without `preventDefault`, a WebGL context does not return.
  const lost = (event: Event): void => {
    event.preventDefault();
    witness.lost = true;
  };
  const back = (): void => returned(witness);
  const witness: Witness = {
    lost: false,
    drop() {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", back);
      context.getExtension?.("WEBGL_lose_context")?.loseContext();
    },
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", back);
  return witness;
}

/**
 * Makes the witness if there is none, or again if the browser dropped it for lack of room: once until
 * one returns, as the new one can push out the context of a 3D game. Call it when a canvas is kept.
 */
export function keepWitness(): void {
  const last = witnesses[witnesses.length - 1];
  if (last && (!last.lost || remade)) return;
  if (typeof CanvasRenderingContext2D === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  // Measured: true in Chromium 153 and Firefox 155, false in WebKit 26.6.
  const made =
    "isContextLost" in CanvasRenderingContext2D.prototype
      ? flatWitness(canvas)
      : webglWitness(canvas);
  if (last) remade = true;
  // Refused: as a lost one, so a page with no context is asked twice and no more.
  witnesses.push(made ?? { lost: true, drop: () => {} });
}

/** Says when the browser has emptied the canvases that a page keeps: make them again, and draw. */
export function createCanvasWatch(onEmptied: () => void): CanvasWatch {
  const watch = { onEmptied };
  watches.add(watch);
  keepWitness();
  return {
    stop() {
      if (watches.delete(watch)) giveBack();
    },
  };
}
