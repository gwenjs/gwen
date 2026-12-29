import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "fixture-provider-dev-reader" },
  setup(_options, kit) {
    kit.addPlugin({
      src: "fixture-provider-dev-reader",
      export: "ReaderPlugin",
    });
  },
});
