import { defineConfig } from "@gwenjs/app";
import { platformer } from "./kits";

export const config = defineConfig({
  modules: [platformer({ gravity: 900, modules: { physics2d: { pixelsPerMeter: 50 } } })],
});
