import { defineGwenModule } from "@gwenjs/kit/module";
import { checkBlock, checkLevel } from "./rules.js";

const rule = (name, call, argument, check) => ({
  name: `blocks:${name}`,
  call,
  from: "block-kit",
  argument,
  check,
});

export default defineGwenModule({
  meta: { name: "block-kit" },
  constantCalls: [
    rule("block", "block", 0, checkBlock),
    rule("level", "defineLevel", 0, checkLevel),
    rule("place", "place", 1, checkBlock),
  ],
  setup(_options, kit) {
    kit.addAutoImports([{ name: "block", from: "block-kit" }]);
  },
});
