import { useStore } from "@gwenjs/core/store";
import { defineSystem } from "@gwenjs/core/system";
import { Level, Run } from "../stores/run";

export const Watch = defineSystem("Watch", () => {
  // Both read in setup: a swap of the system has to find the scene of the old install.
  const run = useStore(Run);
  const level = useStore(Level);
  globalThis.__storeSystem = "v1";
  globalThis.__storeStates = { run, level };
  globalThis.__storeRead = { run: run.score, level: level.score };
});
