import { definePlugin } from "@gwenjs/kit/plugin";

export const DevOnlyPlugin = definePlugin((options: { tag: string }) => ({
  name: "fixture:dev-only",
  setup() {
    Reflect.set(globalThis, "dev-only-declaration-sentinel", options.tag);
  },
}));
