import { defineGwenModule } from "@gwenjs/kit/module";
import type { HiddenOptions } from "./hidden-types.js";

export const hidden = defineGwenModule<HiddenOptions>({ meta: { name: "@t/hidden" }, setup() {} });
