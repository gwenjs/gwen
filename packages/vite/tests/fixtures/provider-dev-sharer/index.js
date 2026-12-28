/**
 * Stands for a package that imports a dependency which a scene of the game imports too, and engine
 * entries as `#gwen/<x>`, which its pre-bundled chunk keeps.
 */
import * as bridge from "#gwen/bridge";
import * as tween from "#gwen/tween";
import { definePlugin } from "@gwenjs/kit/plugin";
import { value } from "fixture-provider-dev-lib";

export const SharerPlugin = definePlugin(() => ({
  name: "provider-dev:sharer",
  setup() {
    globalThis.__providerDevShared = [value, typeof bridge, typeof tween];
  },
}));
