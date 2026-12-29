import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "fixture-provider-dev-visual" },
  implements: { visual: "fixture-provider-dev-visual/visual" },
  setup(_options, kit) {
    kit.addPlugin({
      src: "fixture-provider-dev-visual",
      export: "VisualPlugin",
    });
  },
});
