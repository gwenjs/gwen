/**
 * @file Says when the browser has emptied the canvases of a page. One canvas of one pixel, the witness,
 * serves every watch. Refused, it is asked again later, when a canvas is kept or drawn. A timer runs only
 * while the browser refuses: it ends the wait, and asks nothing.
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
/** The last one given is at the end. The others have not returned yet: they are heard still. */
let witnesses: Witness[] = [];
/** A lost one was made again, and none has returned since. */
let remade = false;
let telling = false;
/** The asks refused in a row. */
let refusals = 0;
/** A refused one is asked at the next call (`due`), or not now (`wait`). Neither: none is refused. */
let retry: "due" | "wait" | undefined;
/** The one timer that turns `wait` into `due`. */
let delay: ReturnType<typeof setTimeout> | undefined;

/** The browser is left alone at this refusal. */
const MOST_REFUSALS = 8;

/** None is refused any more. */
function forget(): void {
  clearTimeout(delay);
  refusals = 0;
  retry = undefined;
}

/** No wait after the first refusal, then 1 s, twice as long each time, and no end after the last. */
function holdBack(): void {
  retry = refusals < 2 ? "due" : "wait";
  if (refusals < 2 || refusals >= MOST_REFUSALS) return;
  delay = setTimeout(
    () => {
      retry = "due";
    },
    1000 * 2 ** (refusals - 2),
  );
}

/** In a signal, the witness stays until every watch is told. */
function giveBack(): void {
  if (telling || watches.size > 0) return;
  for (const witness of witnesses) witness.drop();
  witnesses = [];
  remade = false;
  forget();
}

/** `witness` is the good one from now on: the others go, and each watch makes its canvases again. */
function tell(witness: Witness): void {
  for (const other of witnesses) if (other !== witness) other.drop();
  witnesses = [witness];
  witness.lost = false;
  forget();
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

/** The browser gives `witness` back: it can draw again, and one more may be made after a drop. */
function returned(witness: Witness): void {
  remade = false;
  tell(witness);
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
    // Born lost: refused, and heard still.
    lost: context.isContextLost?.() === true,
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
    lost: context.isContextLost?.() === true,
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

/** Asks the browser for one more witness. */
function ask(): void {
  if (typeof CanvasRenderingContext2D === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  // Measured: true in Chromium 153 and Firefox 155, false in WebKit 26.6.
  const made =
    "isContextLost" in CanvasRenderingContext2D.prototype
      ? flatWitness(canvas)
      : webglWitness(canvas);
  const refused = !made || made.lost;
  const late = !refused && refusals > 0;
  if (refused) {
    // A dropped one that is made again is not asked twice at once: its waits start at 1 s.
    refusals = refusals === 0 && witnesses.length > 0 ? 2 : refusals + 1;
    holdBack();
  } else forget();
  if (made) witnesses.push(made);
  if (!late) return;
  // The canvases kept until now were not watched. Not told in this call: a painter asks while it draws.
  queueMicrotask(() => {
    // Not if the last watch has stopped since, even when another one has come.
    if (made && witnesses.includes(made)) tell(made);
  });
}

/** Asks again for a refused witness, when it is time. Call it for each picture of a kept canvas. */
export function askWitness(): void {
  if (retry === "due") ask();
}

/**
 * Makes the witness if there is none. A refused one is asked again, later each time. One that the browser
 * dropped for lack of room is made again once until one returns, as the new one can push out the context
 * of a 3D game. Call it when a canvas is kept.
 */
export function keepWitness(): void {
  if (retry === "wait") return;
  const last = witnesses[witnesses.length - 1];
  if (retry === undefined && last) {
    if (!last.lost || remade) return;
    remade = true;
  }
  ask();
}

/**
 * Says when the browser has emptied the canvases that a page keeps: make them again, and draw. Also said
 * once when the browser gives its witness after a refusal: nothing was watched until then.
 */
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
