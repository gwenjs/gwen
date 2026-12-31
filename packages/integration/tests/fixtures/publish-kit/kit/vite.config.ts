import { gwenLibrary } from "@gwenjs/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [gwenLibrary()],
  build: {
    lib: { entry: { index: "src/index.ts", module: "src/module.ts" }, formats: ["es"] },
    rollupOptions: { external: /^@gwenjs\// },
  },
});
