/** Stands for a package that imports a dependency which a scene of the game imports too. */
import { definePlugin } from "@gwenjs/kit/plugin";
import { value } from "fixture-provider-dev-lib";

export const SharerPlugin = definePlugin(() => ({
  name: "provider-dev:sharer",
  setup() {
    globalThis.__providerDevShared = value;
  },
}));
