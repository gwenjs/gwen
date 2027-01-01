import { defineScene, onEnter } from "@gwenjs/core/scene";
import { draw, repeated, turned } from "../draw";

export const Main = defineScene("main", () => {
  onEnter(() => {
    globalThis.__drawBackdrop = draw;
    globalThis.__turnBackdrop = turned;
    globalThis.__repeatBackdrop = repeated;
  });
});
