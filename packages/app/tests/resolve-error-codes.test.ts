import { expect, it } from "vitest";
import * as errorCodes from "../src/error-codes";
import * as resolve from "../src/resolve";

it("resolve entry exports the app error codes", () => {
  const codes: unknown = Reflect.get(resolve, "AppErrorCodes");
  expect(codes).toBe(errorCodes.AppErrorCodes);
  const missing =
    typeof codes === "object" && codes !== null
      ? Reflect.get(codes, "MODULE_ENTRY_MISSING")
      : undefined;
  expect(missing).toBe("APP:MODULE_ENTRY_MISSING");
});
