import { defineScene, onEnter } from "@gwenjs/core/scene";
import { games } from "../game";

export const Main = defineScene("main", () => {
  onEnter(() => {
    globalThis.__canvasBox = games();
  });
});
