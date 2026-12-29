import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useHTML } from "@gwenjs/renderer-html";

export const GameScene = defineScene("Game", () => {
  onEnter(() => {
    useHTML("main").mount("<b>page size</b>");
  });
});
