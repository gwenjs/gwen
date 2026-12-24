import { defineGwenModule } from "@gwenjs/kit/module";
import type { GwenFeatureDeclaration } from "@gwenjs/schema";
import type { TweenPluginOptions } from "./engine-plugin.js";

declare module "@gwenjs/schema" {
  interface GwenFeatureRegistry {
    /** The tween runtime: `useTween`, `useSequence` and the service `tween:manager`. */
    tweens: boolean;
  }
}

/** The tween runtime ships only when the game, or a package it installs, can run a tween. */
const TWEENS: GwenFeatureDeclaration = {
  name: "tweens",
  flag: "__GWEN_TWEENS__",
  uses: [
    ...["@gwenjs/core/tween", "#gwen/tween"].flatMap((from) => [
      { import: "useTween", from },
      { import: "useSequence", from },
    ]),
    { service: "tween:manager" },
  ],
  packages: ["@gwenjs/core"],
};

export default defineGwenModule<TweenPluginOptions>({
  meta: { name: "@gwenjs/core:tween", configKey: "tween" },
  features: [TWEENS],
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
