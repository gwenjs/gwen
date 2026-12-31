import { createEngine } from "@gwenjs/core";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineSystem } from "@gwenjs/core/system";
import * as glue from "@gwenjs/core/wasm/light/factory";
import { RenderHostPlugin, ScreenPlugin, useScreen } from "@gwenjs/renderer-core";
import { pictures } from "../pictures";
import { probe } from "../probe";

export const Main = defineScene("main", () => {
  onEnter(() => {
    globalThis.__shown = pictures();
    const games = new Map<
      string,
      { stop(): Promise<void>; pixels(): readonly [number, number] | undefined }
    >();
    globalThis.__games = {
      // Another game on an element of the page.
      async open(id, canvas) {
        const container = document.getElementById(id);
        // No game: the test then finds nothing told to its renderer.
        if (container === null) return;
        const engine = await createEngine({ glue });
        await engine.use(RenderHostPlugin({ container }));
        await engine.use(ScreenPlugin());
        engine.inject("layerManager").register(probe(id, canvas));
        let screen: ReturnType<typeof useScreen> | undefined;
        const Screen = defineSystem(`host-size:${id}`, () => {
          screen = useScreen("main");
        });
        await engine.use(Screen());
        await engine.start();
        games.set(id, {
          stop: () => engine.stop(),
          pixels: () => screen && [screen.pixels.width, screen.pixels.height],
        });
      },
      stop: async (id) => games.get(id)?.stop(),
      pixels: (id) => games.get(id)?.pixels(),
    };
  });
});
