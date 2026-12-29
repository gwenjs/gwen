// A module with explicit options and no written type.
import { defineGwenModule } from "@gwenjs/kit/module";

export interface NamedOptions {
  level: number;
}

export default defineGwenModule<NamedOptions>({ meta: { name: "@t/named" }, setup() {} });
