/** Games whose only renderer is an HTML one: no canvas. A test reads what each was given. */
import { createEngine } from "@gwenjs/core";
import { defineSystem } from "@gwenjs/core/system";
import * as glue from "@gwenjs/core/wasm/light/factory";
import {
  BrowserSizeProvider,
  RENDERER_CONTRACT_VERSION,
  RenderHostPlugin,
  ScreenPlugin,
  useScreen,
  type RendererService,
} from "@gwenjs/renderer-core";

/** What one game gives the reads of the test. */
interface Game {
  readonly element: HTMLElement;
  look(): Laid;
}

async function open(
  id: string,
  options: { transition?: boolean; ofElement?: boolean; external?: boolean } = {},
): Promise<Game> {
  const element = document.body.appendChild(document.createElement("div"));
  element.style.cssText = "width:400px;height:200px";
  if (options.transition === true) element.style.transition = "width 300ms linear";

  const engine = await createEngine({ glue });
  await engine.use(RenderHostPlugin({ container: element }));
  await engine.use(ScreenPlugin());
  if (options.ofElement === true) {
    engine.provide("screenSizeProvider", BrowserSizeProvider(element));
  }

  const layer = document.createElement("div");
  let given = 0;
  const renderer: RendererService = {
    name: id,
    contractVersion: RENDERER_CONTRACT_VERSION,
    layers: { hud: { order: 10, coordinate: "screen" } },
    getLayerElement: () => layer,
    mount() {},
    unmount() {},
    resize(width) {
      given = width;
    },
  };
  engine.inject("layerManager").register(renderer);

  let screen: ReturnType<typeof useScreen> | undefined;
  const Screen = defineSystem(`html:${id}`, () => {
    screen = useScreen("main");
  });
  await engine.use(Screen());

  if (options.external === true) await engine.startExternal();
  else await engine.start();

  return {
    element,
    look: () => ({ element: element.clientWidth, given, screen: screen?.pixels.width ?? 0 }),
  };
}

export function htmlGames(): NonNullable<typeof globalThis.__html> {
  const games = new Map<string, Game>();
  return {
    async open(id, options) {
      games.set(id, await open(id, options));
    },
    run(id, count, width) {
      const game = games.get(id);
      // No game: the test then finds no picture.
      if (game === undefined) return Promise.resolve([]);
      // The message of a picture is read after the browser drew it.
      const { port1, port2 } = new MessageChannel();
      const laid: Laid[] = [];
      return new Promise((done) => {
        port1.onmessage = () => {
          laid.push(game.look());
          if (laid.length < count) return;
          port1.close();
          done(laid);
        };
        let at = 0;
        const next = (): void => {
          if (at === 0 && width !== undefined) game.element.style.width = `${width}px`;
          at += 1;
          if (at < count) requestAnimationFrame(next);
          port2.postMessage(0);
        };
        requestAnimationFrame(next);
      });
    },
  };
}
