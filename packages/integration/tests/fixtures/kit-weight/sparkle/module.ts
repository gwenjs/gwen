/** A module whose feature ships only when something outside its package uses `useSparkle`. */

import { fileURLToPath } from "node:url";
import { defineGwenModule } from "@gwenjs/kit/module";

export default defineGwenModule({
  meta: { name: "kit-weight-sparkle" },
  features: [
    {
      name: "sparkle",
      flag: "__GWEN_SPARKLE__",
      uses: [{ import: "useSparkle", from: "kit-weight-sparkle" }],
    },
  ],
  setup(_options, kit) {
    const src = fileURLToPath(new URL("./plugin.ts", import.meta.url));
    kit.addPlugin({ src, export: "SparklePlugin" });
  },
});
