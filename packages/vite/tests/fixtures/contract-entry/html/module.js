import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "contract-entry-html" },
  implements: { visual: "contract-entry-html/visual" },
  setup(_options, gwen) {
    gwen.addPlugin({ src: "contract-entry-html", export: "HtmlPlugin" });
  },
});
