import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "dev-only-declaration" },
  setup(_options, gwen) {
    gwen.addPlugin({
      src: "/src/dev-plugin.ts",
      export: "DevOnlyPlugin",
      options: { tag: "dev-only-option" },
      devOnly: true,
    });
  },
});
