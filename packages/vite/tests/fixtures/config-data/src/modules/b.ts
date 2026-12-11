import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "config-data-b" },
  setup(_options, gwen) {
    gwen.addPlugin({ src: "/src/plugin-b.ts", export: "PluginB" });
  },
});
