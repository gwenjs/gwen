import { definePlugin } from "@gwenjs/kit/plugin";

declare global {
  var __devOnlyDeclaration: { sentinel: string; tag: string } | undefined;
}

export const DevOnlyPlugin = definePlugin((options: { tag: string }) => ({
  name: "fixture:dev-only",
  setup() {
    globalThis.__devOnlyDeclaration = {
      sentinel: "dev-only-declaration-sentinel",
      tag: options.tag,
    };
  },
}));
