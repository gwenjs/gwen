import { createEngine } from "@gwenjs/core";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import * as glue from "@gwenjs/core/wasm/light/factory";
import { RenderHostPlugin } from "@gwenjs/renderer-core";
import { register, type Kind } from "../renderers";

export const Main = defineScene("main", () => {
  onEnter(() => {
    // Another engine on an element of the page, with a renderer of the kind asked for.
    const open = async (container: HTMLElement, kind: Kind) => {
      const engine = await createEngine({ glue });
      await engine.use(RenderHostPlugin({ container }));
      register(engine, kind);
      await engine.start();
    };
    globalThis.__open = open;
    // The same, with the layer of order -1 alone.
    globalThis.__openLayers = (container: HTMLElement) => open(container, "under");
  });
});
