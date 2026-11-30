import { definePlugin } from "@gwenjs/kit/plugin";

declare global {
  var __linkedVersion: string | undefined;
}

export const LinkedPlugin = definePlugin(() => ({
  name: "hmr:linked",
  setup() {
    globalThis.__linkedVersion = "v1";
  },
}));
