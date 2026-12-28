import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "fixture-provider-dev-state" },
  setup(_options, kit) {
    kit.addPlugin({
      src: "fixture-provider-dev-state",
      export: "StatePlugin",
    });
  },
});
