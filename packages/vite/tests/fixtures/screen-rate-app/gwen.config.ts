import { defineConfig } from "@gwenjs/app";
import { options } from "./src/options";

// The test lists physics2d and camera-core: the vite package imports no physics package.
export default defineConfig({ mainScene: "main", ...options });
