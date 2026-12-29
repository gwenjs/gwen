/** The package that implements `visual`: it writes in the state of its implementation. */
import { definePlugin } from "@gwenjs/kit/plugin";
import { write } from "./visual.js";

export const VisualPlugin = definePlugin(() => ({
  name: "provider-dev:visual",
  setup() {
    write("visual");
  },
}));
