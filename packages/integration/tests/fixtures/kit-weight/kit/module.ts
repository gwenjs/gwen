/** A platformer kit: it brings the real physics2d and a package with a feature of its own. */

import { defineGwenModule } from "@gwenjs/kit/module";
import physics2d from "@gwenjs/physics2d/module";
import sparkle from "../sparkle/module.ts";

export default defineGwenModule({
  meta: { name: "kit-weight-kit" },
  modules: () => ({
    physics2d: physics2d({ gravity: { x: 0, y: 900 }, pixelsPerMeter: 40 }),
    sparkle: sparkle(),
  }),
  setup() {},
});
