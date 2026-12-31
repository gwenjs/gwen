/** A game whose renderer of kind `surface` draws a 2D canvas sized by `createCanvasBox`. */
import { createEngine } from "@gwenjs/core";
import * as glue from "@gwenjs/core/wasm/light/factory";
import * as renderer from "@gwenjs/renderer-core";

/** The canvas of the one game of the page, with what gwen said last. */
function boxRenderer() {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let box: renderer.CanvasBox | undefined;
  let size: [number, number, number] = [0, 0, 1];
  const service: renderer.SurfaceRendererService = {
    name: "canvas-box",
    contractVersion: renderer.RENDERER_CONTRACT_VERSION,
    kind: "surface",
    layers: { scene: { order: 0, coordinate: "world" } },
    getLayerElement: () => canvas,
    mount() {
      box = renderer.createCanvasBox(canvas);
    },
    unmount() {
      box?.stop();
    },
    resize(width, height, density) {
      size = [width, height, density];
      box?.resize(width, height, density);
    },
    renderViews() {
      if (context === null) return;
      box?.beginPicture();
      context.fillStyle = "#f00";
      context.fillRect(0, 0, canvas.width, canvas.height);
    },
  };
  return {
    canvas,
    service,
    rounded: (): [number, number] => [Math.round(size[0] * size[2]), Math.round(size[1] * size[2])],
    /** The alpha of the middle pixel of the canvas. */
    alpha: (): number =>
      context?.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3] ?? 0,
    again: (): void => box?.resize(...size),
  };
}

const frame = (): Promise<number> => new Promise(requestAnimationFrame);

export function games(): NonNullable<typeof globalThis.__canvasBox> {
  const element = document.createElement("div");
  const game = boxRenderer();
  const { canvas } = game;
  async function start(container: HTMLElement, size?: readonly [number, number]): Promise<void> {
    const engine = await createEngine({ glue });
    await engine.use(renderer.RenderHostPlugin({ container }));
    await engine.use(renderer.ScreenPlugin());
    if (size !== undefined) {
      const [width, height] = size;
      engine.provide("screenSizeProvider", renderer.StaticSizeProvider({ width, height }));
    }
    engine.inject("layerManager").register(game.service);
    await engine.start();
  }
  function sheet(css: string): void {
    const style = document.querySelector("style");
    if (style) style.textContent = `html, body { margin: 0 } ${css}`;
  }
  return {
    async open(css, size) {
      document.body.append(element);
      element.style.cssText = css;
      await start(element, size);
    },
    async openOnBody(css, text, size) {
      sheet(css);
      document.body.append(text);
      await start(document.body, size);
    },
    sheet,
    style(css) {
      // The render host gave the element its position: a new CSS must not take it away.
      element.style.cssText = `position:relative;${css}`;
    },
    look() {
      const { width, height } = canvas.getBoundingClientRect();
      return {
        box: [width, height],
        pixels: [canvas.width, canvas.height],
        rounded: game.rounded(),
      };
    },
    count() {
      return new Promise((done) => {
        const observer = new ResizeObserver(([entry]) => {
          observer.disconnect();
          const counted = entry?.devicePixelContentBoxSize[0];
          done([counted?.inlineSize ?? 0, counted?.blockSize ?? 0]);
        });
        observer.observe(canvas, { box: "device-pixel-content-box" });
      });
    },
    pictures(styles) {
      // The message of a picture is read after the browser drew it.
      const { port1, port2 } = new MessageChannel();
      const alphas: number[] = [];
      return new Promise((done) => {
        let at = 0;
        const next = (): void => {
          const css = styles[at];
          at += 1;
          if (at < styles.length) requestAnimationFrame(next);
          if (css !== undefined) element.style.cssText = `position:relative;${css}`;
          port2.postMessage(0);
        };
        port1.onmessage = () => {
          alphas.push(game.alpha());
          if (alphas.length < styles.length) return;
          port1.close();
          done(alphas);
        };
        requestAnimationFrame(next);
      });
    },
    async resizeInObserver() {
      const node = element.appendChild(document.createElement("div"));
      await new Promise<void>((done) => {
        const observer = new ResizeObserver(() => {
          observer.disconnect();
          game.again();
          done();
        });
        observer.observe(node);
      });
      for (let count = 0; count < 3; count += 1) await frame();
      node.remove();
    },
  };
}
