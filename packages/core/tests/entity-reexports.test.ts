import { describe, expect, it } from "vitest";
import * as core from "@gwenjs/core";
import * as schema from "@gwenjs/schema";
// entityGeneration and entityIndex: the core module that re-exports them from schema.
import { entityGeneration, entityIndex } from "../../core/src/types/entity.ts";

describe("entity ids", () => {
  it("entityIndex rejects a number with CORE:INVALID_ENTITY_ID", () => {
    let caught: unknown;
    try {
      schema.entityIndex(1 as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(schema.GwenError);
    if (!(caught instanceof schema.GwenError)) return;
    expect(caught.code).toBe("CORE:INVALID_ENTITY_ID");
    expect(caught.code).toBe(core.CoreErrorCodes.INVALID_ENTITY_ID);
    expect(caught.message).toContain("EntityId must be a bigint.");
    expect(caught.composable).toBe("entityIndex");
  });

  it("entityGeneration rejects a number with CORE:INVALID_ENTITY_ID", () => {
    let caught: unknown;
    try {
      schema.entityGeneration(1 as never);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(schema.GwenError);
    if (!(caught instanceof schema.GwenError)) return;
    expect(caught.code).toBe("CORE:INVALID_ENTITY_ID");
    expect(caught.code).toBe(core.CoreErrorCodes.INVALID_ENTITY_ID);
    expect(caught.message).toContain("EntityId must be a bigint.");
    expect(caught.composable).toBe("entityGeneration");
  });

  it("core re-exports the same entity functions", () => {
    expect(core.createEntityId).toBe(schema.createEntityId);
    expect(core.unpackEntityId).toBe(schema.unpackEntityId);
    expect(entityIndex).toBe(schema.entityIndex);
    expect(entityGeneration).toBe(schema.entityGeneration);
  });
});
