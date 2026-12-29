import { defineConfig } from "@gwenjs/app";
import assets from "@gwenjs/assets/module";
import camera2d from "@gwenjs/camera2d/module";
import camera3d from "@gwenjs/camera3d/module";
import input from "@gwenjs/input/module";
import rendererHtml from "@gwenjs/renderer-html/module";
import rendererThree from "@gwenjs/renderer-three/module";

export default defineConfig({
  mainScene: "Game",
  contracts: { visual: "@gwenjs/renderer-html" },
  modules: [
    input,
    rendererHtml({ layers: { hud: { order: 100, coordinate: "world" } } }),
    camera2d,
    camera3d,
    rendererThree,
    assets,
  ],
});
