import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "fixture-provider-dev-sharer" },
  setup(_options, kit) {
    kit.addPlugin({
      src: "fixture-provider-dev-sharer",
      export: "SharerPlugin",
    });
  },
});
