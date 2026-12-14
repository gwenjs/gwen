import { defineGwenModule } from "@gwenjs/kit/module";

// A valid type, invalid at runtime: `meta.name` may not start with a space.
export default defineGwenModule({
  meta: { name: " x" },
  setup() {},
});
