import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "contract-entry-canvas" },
  implements: { visual: "contract-entry-canvas/visual" },
  setup(_options, gwen) {
    gwen.addPlugin({ src: "contract-entry-canvas", export: "CanvasPlugin" });
  },
});
