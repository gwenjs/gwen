import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  modules: ["@gwenjs/physics2d"],
  plugins: [{ src: "/src/plugins/audio.ts", export: "AudioPlugin" }],
});
