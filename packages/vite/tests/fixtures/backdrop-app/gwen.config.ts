import { defineConfig } from "@gwenjs/app";

export default defineConfig({
  plugins: [{ src: "@gwenjs/renderer-core", export: "RenderHostPlugin" }],
  mainScene: "main",
});
