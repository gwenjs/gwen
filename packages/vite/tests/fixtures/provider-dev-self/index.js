/** The package of its repository, built to `dist`: an inner file of it imports the dependency. */
import { definePlugin } from "@gwenjs/kit/plugin";
import { read } from "./read.js";

export const SelfPlugin = definePlugin((options) => ({
  name: "provider-dev:self",
  setup() {
    globalThis.__providerDevSelf = options?.label ?? read();
  },
}));
