import { defineConfig } from "@gwenjs/app";
import physics2d from "@gwenjs/physics2d/module";

export default defineConfig({
  mainScene: "main",
  modules: [physics2d({ debug: true, gravity: { x: 0, y: 30 }, suspectWarnings: false })],
});
