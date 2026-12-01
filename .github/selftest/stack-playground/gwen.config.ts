import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  mainScene: "Game",
  modules: [
    "@gwenjs/input",
    "@gwenjs/renderer-html",
    "@gwenjs/camera2d",
    "@gwenjs/camera3d",
    "@gwenjs/renderer-three",
    "@gwenjs/assets",
  ],
  rendererHtml: { layers: { hud: { order: 100, coordinate: "world" } } },
});
