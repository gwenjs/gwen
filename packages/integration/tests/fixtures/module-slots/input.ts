// The package a kit marks optional: only `import()` reaches it.
import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "@t/input" },
  defaults: { volume: 1 },
  setup() {},
});
