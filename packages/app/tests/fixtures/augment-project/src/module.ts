import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule<{ level: number }>({
  meta: { name: "@test/fixture" },
  defaults: { level: 0 },
  setup() {},
});
