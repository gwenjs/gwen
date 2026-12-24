import { defineScene, useSystem } from "@gwenjs/core/scene";
import { Run } from "../stores/run";
import { Watch } from "../systems/watch";

export const Main = defineScene("main", () => {
  globalThis.__storeScene = "v1";
  globalThis.__storeFirst = Run.init().score;
  useSystem(Watch());
});
