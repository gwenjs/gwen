/// <reference types="vite/client" />
import { expectTypeOf, test } from "vitest";
import { useService } from "@gwenjs/core/system";
import type { ScreenSizeProvider as SchemaScreenSizeProvider } from "@gwenjs/schema";
import type { ScreenService } from "../../src/screen-service.js";
import type { ScreenSizeProvider } from "../../src/index.js";

expectTypeOf(useService("screenService")).toEqualTypeOf<ScreenService>();

test("screenSizeProvider is the schema ScreenSizeProvider", () => {
  expectTypeOf(useService("screenSizeProvider")).toEqualTypeOf<SchemaScreenSizeProvider>();
  expectTypeOf<ScreenSizeProvider>().toEqualTypeOf<SchemaScreenSizeProvider>();
});
