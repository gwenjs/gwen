import { expectTypeOf, it } from "vitest";
import type { GwenBaseConfig } from "@gwenjs/schema";

type Entry = NonNullable<GwenBaseConfig["modules"]>[number];

it("modules refuses string and tuple", () => {
  expectTypeOf<string>().not.toExtend<Entry>();
  expectTypeOf<[string, Record<string, unknown>?]>().not.toExtend<Entry>();
  expectTypeOf<{ readonly meta: { readonly name: string } }>().toExtend<Entry>();
});
