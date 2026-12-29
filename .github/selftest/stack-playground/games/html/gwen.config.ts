import { defineConfig } from "@gwenjs/app";
import rendererHtml from "@gwenjs/renderer-html/module";

// One renderer, and its default layer `main`: a screen layer with no viewport. Its box comes from the
// CSS of the page only, while a world layer gets the size of the window written on it.
export default defineConfig({ mainScene: "Game", modules: [rendererHtml] });
