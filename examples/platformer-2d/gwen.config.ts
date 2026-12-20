import { defineConfig } from "@gwenjs/app";
import physics2d from "@gwenjs/physics2d/module";

// World units are pixels: 50 per metre. Gravity follows it (+490.5), so none is set here.
export const physics2dOptions = { pixelsPerMeter: 50 };

export default defineConfig({
  mainScene: "menu",
  modules: [physics2d(physics2dOptions)],
  engine: { maxEntities: 2000, targetFPS: 60, physicsHz: 60 },
});
