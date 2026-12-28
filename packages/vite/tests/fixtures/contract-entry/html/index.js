import { definePlugin } from "@gwenjs/kit/plugin";
import { state } from "./state.js";

export const HtmlPlugin = definePlugin(() => ({
  name: "contract-entry:html",
  setup() {
    state.drawer = "html";
  },
}));
