import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "fixture-provider-dev-self" },
  setup(_options, kit) {
    kit.addPlugin({
      src: "fixture-provider-dev-self",
      export: "SelfPlugin",
    });
  },
});
