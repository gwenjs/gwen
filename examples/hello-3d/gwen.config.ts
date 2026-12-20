import { defineConfig } from "@gwenjs/app";
import physics3d from "@gwenjs/physics3d/module";

export default defineConfig({ mainScene: "World", modules: [physics3d()] });
