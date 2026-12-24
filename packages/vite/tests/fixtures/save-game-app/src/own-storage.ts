import { definePlugin } from "@gwenjs/kit/plugin";

/** A storage of the game, on `localStorage`: a test lists it in the config. */
export const OwnStoragePlugin = definePlugin({ provides: ["saveStorage"] }, () => ({
  name: "save-game:own-storage",
  setup(engine) {
    engine.provide("saveStorage", {
      read: async (slot) => localStorage.getItem(`own:${slot}`) ?? undefined,
      write: async (slot, text) => localStorage.setItem(`own:${slot}`, text),
      remove: async (slot) => localStorage.removeItem(`own:${slot}`),
    });
  },
}));
