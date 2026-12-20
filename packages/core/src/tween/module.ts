import { defineGwenModule } from "@gwenjs/kit/module";
import type { TweenPluginOptions } from "./engine-plugin.js";

export default defineGwenModule<TweenPluginOptions>({
  meta: { name: "@gwenjs/core:tween", configKey: "tween" },
  defaults: { poolSize: 256 },
  setup(opts, gwen) {
    gwen.addPlugin({
      src: "@gwenjs/core/bootstrap",
      export: "TweenPlugin",
      name: "gwen:tween",
      options: opts,
      provides: ["tween:manager"],
    });
    gwen.addAutoImports([
      { name: "useTween", from: "@gwenjs/core/tween" },
      { name: "useSequence", from: "@gwenjs/core/tween" },
    ]);
  },
});
