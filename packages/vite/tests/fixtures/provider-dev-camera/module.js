import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "fixture-provider-dev-camera" },
  setup(_options, kit) {
    kit.addPlugin({
      src: "fixture-provider-dev-camera",
      export: "CameraProbePlugin",
      requires: { plugins: ["camera-core"] },
    });
  },
});
