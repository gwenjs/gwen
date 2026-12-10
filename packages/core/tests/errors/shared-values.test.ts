/**
 * The core error codes are one object, declared in `@gwenjs/schema` and re-exported by core.
 */

import { describe, expect, it } from "vitest";
import { CoreErrorCodes as schemaCodes } from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import { CoreErrorCodes as coreCodes, GwenConfigError } from "../../src/index";

async function rejection(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("core error codes shared with schema", () => {
  it("CoreErrorCodes is one object from schema and from core", () => {
    expect(coreCodes).toBe(schemaCodes);
    for (const [key, code] of Object.entries(coreCodes)) {
      expect(Reflect.get(schemaCodes, key)).toBe(code);
    }
  });

  it("a thrown GwenConfigError carries the schema code", async () => {
    expect(schemaCodes).toBeDefined();
    const error = await rejection(() => createEngine({ maxEntities: -1 }));
    expect(error).toBeInstanceOf(GwenConfigError);
    expect(error).toHaveProperty("code", schemaCodes.INVALID_CONFIG);
  });
});
