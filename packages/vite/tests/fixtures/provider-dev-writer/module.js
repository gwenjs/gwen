import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "fixture-provider-dev-writer" },
  setup(_options, kit) {
    kit.addPlugin({
      src: "fixture-provider-dev-writer",
      export: "WriterPlugin",
    });
  },
});
