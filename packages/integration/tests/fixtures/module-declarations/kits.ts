// Modules that bring others: a kit, then a kit of kits.
import { defineGwenModule, optionalModule } from "@gwenjs/kit/module";

export const camera = defineGwenModule({
  meta: { name: "@t/camera" },
  defaults: { zoom: 1 },
  setup() {},
});

export const rig = defineGwenModule({
  meta: { name: "@t/rig" },
  defaults: { gravity: 981 },
  modules: () => ({
    camera: camera(),
    extra: optionalModule(async () => camera(), { package: "@gwenjs/kit" }),
  }),
  setup() {},
});

export const stage = defineGwenModule({
  meta: { name: "@t/stage" },
  modules: () => ({ called: rig(), bare: rig }),
  setup() {},
});
