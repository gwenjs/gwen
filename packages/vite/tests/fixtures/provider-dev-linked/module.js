import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "fixture-provider-dev-linked" },
  setup(_options, kit) {
    kit.addPlugin({
      src: "fixture-provider-dev-linked",
      export: "LinkedPlugin",
    });
  },
});
