import { defineConfig } from "@gwenjs/app";
import camera3d from "@gwenjs/camera3d/module";
import rendererThree from "@gwenjs/renderer-three/module";

export default defineConfig({ mainScene: "Game", modules: [camera3d, rendererThree] });
