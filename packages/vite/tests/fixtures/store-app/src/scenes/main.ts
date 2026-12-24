import { defineScene } from "@gwenjs/core/scene";
import { defineStore, useStore } from "@gwenjs/core/store";

const Run = defineStore("run", () => ({ score: 0 }));

export const Main = defineScene("main", () => {
  console.log(useStore(Run).score);
});
