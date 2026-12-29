import type * as Kit from "@gwenjs/kit/module";
import type * as Schema from "@gwenjs/schema";

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type Options = { level: number };

export const call: Equal<Schema.GwenModuleCall<Options>, Kit.GwenModuleCall<Options>> = true;
export const bare: Equal<Schema.GwenModuleBare, Kit.GwenModuleBare> = true;
export const differ: Equal<Schema.GwenModuleBare, Schema.GwenModuleCall> = true; // error: true
