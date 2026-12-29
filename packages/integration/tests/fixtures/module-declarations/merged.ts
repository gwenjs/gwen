// The game fills `Names` by declaration merging, after the declarations are built.
import { defineGwenModule } from "@gwenjs/kit/module";

export interface Names {}

export interface MergedOptions {
  entities?: { [K in keyof Names]?: string };
}

export default defineGwenModule<MergedOptions>({ meta: { name: "@t/merged" }, setup() {} });
