import { defineConfig } from "@gwenjs/app";
import physics2d from "@gwenjs/physics2d/module";

export default defineConfig({
  modules: [physics2d()],
  plugins: [{ src: "/src/plugins/audio.ts", export: "AudioPlugin" }],
});
