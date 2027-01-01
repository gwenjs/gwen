import { defineScene, onEnter } from "@gwenjs/core/scene";
import { draw } from "../draw";

export const Main = defineScene("main", () => {
  onEnter(() => {
    globalThis.__drawBackdrop = draw;
  });
});
