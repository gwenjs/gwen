// The kits of the fixtures. No fault here: a diagnostic in this file fails every test.
import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";

export const sound = defineGwenModule({
  meta: { name: "@t/sound" },
  defaults: { volume: 1, muted: false },
  setup() {},
});

export const camera = defineGwenModule({
  meta: { name: "@t/camera" },
  defaults: { zoom: 1 },
  setup() {},
});

export const rig = defineGwenModule({
  meta: { name: "@t/rig" },
  defaults: { shake: false },
  modules: () => ({ camera: camera() }),
  setup() {},
});

export const platformer = defineGwenModule({
  meta: { name: "@t/platformer" },
  defaults: { gravity: 981 },
  modules: (options) => ({
    physics2d: physics2d({ gravity: { x: 0, y: options.gravity } }),
    input: optionalModule(async () => (await import("./input")).default({ volume: 1 }), {
      package: "@gwenjs/kit",
    }),
    rig: rig(),
  }),
  setup() {},
});

export const asyncKit = defineGwenModule({
  meta: { name: "@t/async-kit" },
  modules: async () => ({ sound: sound() }),
  setup() {},
});

// Two levels of kits with no option of their own.
export const stage = defineGwenModule({
  meta: { name: "@t/stage" },
  modules: () => ({ sound: sound() }),
  setup() {},
});

export const theater = defineGwenModule({
  meta: { name: "@t/theater" },
  modules: () => ({
    called: stage(),
    bare: stage,
    lazy: optionalModule(async () => stage(), { package: "@gwenjs/kit" }),
  }),
  setup() {},
});
