import { definePlugin } from "@gwenjs/kit/plugin";
import { state } from "./state.js";

export const CanvasPlugin = definePlugin(() => ({
  name: "contract-entry:canvas",
  setup() {
    state.drawer = "canvas";
  },
}));
