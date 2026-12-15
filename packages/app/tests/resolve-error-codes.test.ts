import { expect, it } from "vitest";
import * as errorCodes from "../src/error-codes";
import * as resolve from "../src/resolve";

it("resolve entry exports the app error codes", () => {
  expect(resolve.AppErrorCodes).toBe(errorCodes.AppErrorCodes);
  expect(resolve.AppErrorCodes.MODULE_ENTRY_MISSING).toBe("APP:MODULE_ENTRY_MISSING");
});
