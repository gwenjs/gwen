import { defineConfig } from "@gwenjs/app";
import { maxEntities } from "./src/cfg/limits";

export default defineConfig({
  mainScene: "menu",
  engine: { maxEntities },
  plugins: [{ src: "/src/cfg/limits-plugin.ts", export: "LimitsPlugin" }],
});
