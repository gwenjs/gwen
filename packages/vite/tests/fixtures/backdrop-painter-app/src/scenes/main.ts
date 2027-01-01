import { defineScene, onEnter } from "@gwenjs/core/scene";
import { draw, repeated, turned } from "../draw";
import * as loss from "../loss";

export const Main = defineScene("main", () => {
  onEnter(() => {
    globalThis.__drawBackdrop = draw;
    globalThis.__turnBackdrop = turned;
    globalThis.__lossBackdrop = loss;
    globalThis.__repeatBackdrop = repeated;
  });
});
