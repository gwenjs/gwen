import { defineScene, onEnter } from "@gwenjs/core/scene";

export const level = defineScene("level", () => {
  onEnter(() => {
    globalThis.__levelEnter = "v1";
  });
});
