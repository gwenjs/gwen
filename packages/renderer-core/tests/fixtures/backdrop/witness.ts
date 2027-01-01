/**
 * A browser for the witness of `createCanvasWatch`, over happy-dom: contexts that only say what they
 * are asked. The events are real events, sent to the real witness.
 */
import { vi } from "vitest";

/** One context that a canvas was asked for, and its size at that time. */
export interface Asked {
  readonly canvas: HTMLCanvasElement;
  readonly type: string;
  readonly width: number;
  readonly height: number;
}

export interface FakeBrowser {
  readonly asked: Asked[];
  /** The witnesses: a WebGL context, or a 2D canvas of one pixel. */
  witnesses(): Asked[];
  /** The canvases whose `fillRect` was called, once for each call. */
  readonly filled: HTMLCanvasElement[];
  /** The canvases whose WebGL context was given back with `loseContext`. */
  readonly givenBack: HTMLCanvasElement[];
  /** Calls of `getImageData`, and of a timer or a frame request. */
  readonly work: string[];
  /** From now on, no context of these types for a canvas that has none yet. */
  readonly refused: Set<string>;
}

export interface FakeOptions {
  /** `isContextLost` is there on a 2D context. */
  readonly lossEvents: boolean;
  /** A 2D context has `fillRect`, and a WebGL one `getExtension`. */
  readonly bare?: boolean;
}

const real = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");

/** Puts back what `fakeBrowser` replaced. */
export function closeBrowser(): void {
  vi.unstubAllGlobals();
  if (real) Object.defineProperty(HTMLCanvasElement.prototype, "getContext", real);
}

export function fakeBrowser({ lossEvents, bare = false }: FakeOptions): FakeBrowser {
  const asked: Asked[] = [];
  const filled: HTMLCanvasElement[] = [];
  const givenBack: HTMLCanvasElement[] = [];
  const work: string[] = [];
  const refused = new Set<string>();

  class Context2D {}
  if (lossEvents)
    Object.defineProperty(Context2D.prototype, "isContextLost", { value: () => false });
  vi.stubGlobal("CanvasRenderingContext2D", Context2D);
  for (const timer of ["setTimeout", "setInterval", "requestAnimationFrame"]) {
    vi.stubGlobal(timer, () => work.push(timer));
  }

  const flat = (canvas: HTMLCanvasElement): object => ({
    canvas,
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
    scale: () => {},
    clearRect: () => {},
    drawImage: () => {},
    getImageData: () => work.push("getImageData"),
    ...(bare ? {} : { fillRect: () => void filled.push(canvas) }),
  });
  const webgl = (canvas: HTMLCanvasElement): object =>
    bare
      ? {}
      : {
          readPixels: () => work.push("readPixels"),
          getExtension: (name: string) =>
            name === "WEBGL_lose_context"
              ? { loseContext: () => void givenBack.push(canvas) }
              : null,
        };

  const contexts = new WeakMap<HTMLCanvasElement, object>();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value(this: HTMLCanvasElement, type: string) {
      const known = contexts.get(this);
      if (known) return known;
      asked.push({ canvas: this, type, width: this.width, height: this.height });
      if (refused.has(type)) return null;
      const made = type === "2d" ? flat(this) : webgl(this);
      contexts.set(this, made);
      return made;
    },
  });

  return {
    asked,
    filled,
    givenBack,
    work,
    refused,
    witnesses: () =>
      asked.filter(({ type, width, height }) => type === "webgl" || (width === 1 && height === 1)),
  };
}

/** Sends a real event to a canvas, as the browser does, and gives it back. */
export function send(canvas: HTMLCanvasElement | undefined, type: string): Event {
  const event = new Event(type, { cancelable: true });
  canvas?.dispatchEvent(event);
  return event;
}
