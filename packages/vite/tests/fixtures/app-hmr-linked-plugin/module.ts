import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "@gwenjs/fixture-app-hmr-linked-plugin" },
  setup(_o, gwen) {
    gwen.addPlugin({ src: "@gwenjs/fixture-app-hmr-linked-plugin", export: "LinkedPlugin" });
  },
});
