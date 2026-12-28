import { defineScene, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { draw } from "contract-entry-kit";

const Draw = defineSystem("Draw", () => {
  onUpdate(() => {
    globalThis.__drawn = draw();
  });
});

export const menu = defineScene("menu", () => {
  useSystem(Draw());
});
