import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  mainScene: "menu",
  modules: ["@gwenjs/physics2d"],
  // World units are pixels: 50 per metre. Gravity follows it (-490.5), so none is set here.
  physics2d: { pixelsPerMeter: 50 },
  engine: { maxEntities: 2000, targetFPS: 60, physicsHz: 60 },
});
