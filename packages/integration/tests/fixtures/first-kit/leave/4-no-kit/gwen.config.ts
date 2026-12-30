import { defineConfig } from "@gwenjs/app";
import physics2d from "@gwenjs/physics2d/module";
import renderer from "@gwenjs/renderer-html/module";

export default defineConfig({ modules: [physics2d(), renderer()] });
