import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "fixture-provider-dev-renderer" },
  setup(_options, kit) {
    kit.addPlugin({
      src: "fixture-provider-dev-renderer",
      export: "RendererProbePlugin",
    });
  },
});
