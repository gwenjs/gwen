/** Kits that bring the real physics2d: in a slot, through a second kit, and in an optional slot. */

import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";

export const platformer = defineGwenModule({
  meta: { name: "kit-import-guard-platformer" },
  // A value no other source writes: the built game holds it only if the plugin is installed.
  modules: () => ({ physics2d: physics2d({ gravity: { x: 0, y: 4321.5 } }) }),
  setup() {},
});

export const world = defineGwenModule({
  meta: { name: "kit-import-guard-world" },
  modules: () => ({ platformer: platformer() }),
  setup() {},
});

export const sandbox = defineGwenModule({
  meta: { name: "kit-import-guard-sandbox" },
  modules: () => ({
    physics2d: optionalModule(async () => (await import("@gwenjs/physics2d/module")).default(), {
      package: "@gwenjs/physics2d",
    }),
  }),
  setup() {},
});
