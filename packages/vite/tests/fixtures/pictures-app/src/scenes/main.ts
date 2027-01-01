import { asFullEngine, createEngine, useEngine } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import * as glue from "@gwenjs/core/wasm/light/factory";
import * as renderer from "@gwenjs/renderer-core";
// What Vite writes for a small SVG: a `data:` url in a build, and a file.
import badge from "../badge.svg";
import badgeFile from "../badge.svg?no-inline";

const HERO = "/pictures/hero.png";
const crowd: renderer.Picture[] = [];

// Ten actors on one file, under two keys: each asks in its factory.
let actors = 0;
const Walker = defineActor(definePrefab([]), () => {
  const key = actors++ % 2 === 0 ? "hero" : "hero-again";
  crowd.push(renderer.pictureOf(useEngine(), { kind: "image", key, url: HERO }));
  return {};
});

export const Main = defineScene("main", () => {
  const engine = useEngine();
  const walker = useActor(Walker);

  onEnter(() => {
    globalThis.__pictures = {
      engine,
      crowd,
      badges: [badge, badgeFile],
      ask: (url, key = url) => renderer.pictureOf(engine, { kind: "image", key, url }),
      pictureOf: renderer.pictureOf,
      forgetPicture: renderer.forgetPicture,
      isSvgPicture: renderer.isSvgPicture,
      askInSetup: async (url) => {
        let asked: renderer.Picture | undefined;
        await engine.use({
          name: "pictures:renderer",
          setup(given) {
            asked = renderer.pictureOf(asFullEngine(given), { kind: "image", key: url, url });
          },
        });
        return asked;
      },
      // A second engine needs the same core glue as the generated entry.
      createEngine: () => createEngine({ glue }),
    };
    for (let each = 0; each < 10; each++) walker.spawn();
  });
});
