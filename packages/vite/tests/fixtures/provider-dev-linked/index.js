/** A linked package built to `dist`: an inner file of it imports the dependency. */
import { definePlugin } from "@gwenjs/kit/plugin";
import { read } from "./read.js";

export const LinkedPlugin = definePlugin(() => ({
  name: "provider-dev:linked",
  setup() {
    globalThis.__providerDevLinked = read();
  },
}));
