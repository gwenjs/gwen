// Modules that bring none: with options, and with no option at all.
import { defineGwenModule } from "@gwenjs/kit/module";

export const sound = defineGwenModule({
  meta: { name: "@t/sound" },
  defaults: { volume: 1 },
  setup() {},
});

export const bare = defineGwenModule({ meta: { name: "@t/bare" }, setup() {} });
