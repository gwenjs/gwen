import { useEngine } from "@gwenjs/core";
import { defineScene } from "@gwenjs/core/scene";
import { defineStore, useStore } from "@gwenjs/core/store";

const Run = defineStore("run", () => ({ score: 0 }));

export const Main = defineScene("main", () => {
  const run = useStore(Run);
  // `useSave` is auto-imported: this game writes no import and no storage plugin for it.
  const save = useSave({ slot: "main", version: 1, stores: [Run] });
  const hasDefault = useEngine().tryInject("saveStorage:default") !== undefined;
  globalThis.__game = { run, save, hasDefault };
});
