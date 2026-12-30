import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";

export default defineGwenModule({
  meta: { name: "coins-kit" },
  modules: () => ({
    physics2d: physics2d(),
    renderer: optionalModule(async () => (await import("@gwenjs/renderer-html/module")).default(), {
      package: "@gwenjs/renderer-html",
    }),
  }),
  setup(_options, gwen) {
    gwen.addPlugin({ src: "coins-kit", export: "CoinsPlugin", provides: ["coins:purse"] });
  },
});
