import { defineScene } from "@gwenjs/core/scene";
import { defineStore, useSave } from "@gwenjs/core/store";

const Run = defineStore("run", () => ({ score: 0 }));

export const Main = defineScene("main", () => {
  const save = useSave({ slot: "main", version: 1, stores: [Run] });
  save.write().then(console.log, console.error);
});
