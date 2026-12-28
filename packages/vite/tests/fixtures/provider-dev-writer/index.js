/** A package that writes in the module state of another one. */
import { definePlugin } from "@gwenjs/kit/plugin";
import { write } from "fixture-provider-dev-state";

export const WriterPlugin = definePlugin(() => ({
  name: "provider-dev:writer",
  setup() {
    write("writer");
  },
}));
