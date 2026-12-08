import { describe, expect, it } from "vitest";
import { CoreErrorCodes } from "@gwenjs/core";

function codeValue(codes: object, key: string): unknown {
  if (!Object.hasOwn(codes, key)) return undefined;
  const value: unknown = Reflect.get(codes, key);
  return value;
}

describe("@gwenjs/core", () => {
  it("CoreErrorCodes carries the WASM_EXPORT_MISSING code", () => {
    expect(codeValue(CoreErrorCodes, "WASM_EXPORT_MISSING")).toBe("CORE:WASM_EXPORT_MISSING");
  });
});
