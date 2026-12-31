import { createEngine } from "@gwenjs/core";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";
import * as glue from "@gwenjs/core/wasm/light/factory";
import {
  RenderHostPlugin,
  ScreenPlugin,
  StaticSizeProvider,
  useScreen,
} from "@gwenjs/renderer-core";
import { htmlGames } from "../html";
import { pictures } from "../pictures";
import { probe } from "../probe";

export const Main = defineScene("main", () => {
  onEnter(() => {
    globalThis.__shown = pictures();
    globalThis.__html = htmlGames();
    const games = new Map<
      string,
      {
        stop(): Promise<void>;
        pixels(): readonly [number, number] | undefined;
        point(x: number, y: number): number[];
      }
    >();
    globalThis.__games = {
      // Another game on an element of the page.
      async open(id, canvas, { on = id, bare, size } = {}) {
        const container = document.getElementById(on);
        // No game: the test then finds nothing told to its renderer.
        if (container === null) return;
        const engine = await createEngine({ glue });
        await engine.use(RenderHostPlugin({ container }));
        await engine.use(ScreenPlugin());
        if (size !== undefined) {
          const [width, height] = size;
          engine.provide("screenSizeProvider", StaticSizeProvider({ width, height }));
        }
        if (bare !== true) engine.inject("layerManager").register(probe(id, canvas));
        let screen: ReturnType<typeof useScreen> | undefined;
        const Screen = defineSystem(`host-size:${id}`, () => {
          screen = useScreen("main");
        });
        await engine.use(Screen());
        await engine.start();
        games.set(id, {
          stop: () => engine.stop(),
          pixels: () => screen && [screen.pixels.width, screen.pixels.height],
          point(x, y) {
            const out = { x: 0, y: 0, scaleX: 0, scaleY: 0 };
            engine.inject("screenService").toGamePoint?.(x, y, out);
            return [out.x, out.y, out.scaleX, out.scaleY];
          },
        });
      },
      stop: async (id) => games.get(id)?.stop(),
      pixels: (id) => games.get(id)?.pixels(),
      point: (id, x, y) => games.get(id)?.point(x, y),
    };
  });
});
