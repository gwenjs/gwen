import { defineConfig } from "@gwenjs/app";

// The test lists physics2d: the vite package imports no physics package (architecture map).
export default defineConfig({ mainScene: "main" });
