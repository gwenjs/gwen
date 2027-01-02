/**
 * A browser for the witness of `createCanvasWatch`, over happy-dom: contexts that only say what they
 * are asked. The events are real events, sent to the real witness.
 */
import { vi } from "vitest";

export type FakeBrowser = ReturnType<typeof fakeBrowser>;

/** `lossEvents`: `isContextLost` is there. `bare`: no `fillRect` and no `getExtension`. */
type FakeOptions = { lossEvents: boolean; bare?: boolean };

const real = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");

/** Puts back what `fakeBrowser` replaced. */
export function closeBrowser(): void {
  vi.unstubAllGlobals();
  if (real) Object.defineProperty(HTMLCanvasElement.prototype, "getContext", real);
}

export function fakeBrowser({ lossEvents, bare = false }: FakeOptions) {
  const asked: { canvas: HTMLCanvasElement; type: string; width: number; height: number }[] = [];
  const filled: HTMLCanvasElement[] = [];
  const givenBack: HTMLCanvasElement[] = [];
  const work: string[] = [];
  const refused = new Set<string>();
  /** The types whose contexts are born lost. */
  const born = new Set<string>();
  const birth = (type: string): object => (born.has(type) ? { isContextLost: () => true } : {});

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
      const made = { ...(type === "2d" ? flat(this) : webgl(this)), ...birth(type) };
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
    born,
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
