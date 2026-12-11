/**
 * Core owns the error codes and re-exports the entity functions of `@gwenjs/schema`.
 * The schema package tests its own functions and imports no core.
 */

import { describe, expect, it } from "vitest";
import * as schema from "@gwenjs/schema";
import * as core from "../src/index.js";
// entityGeneration and entityIndex: the core module that re-exports them from schema.
import { entityGeneration, entityIndex } from "../src/types/entity.ts";

function thrownBy(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("core and the entity ids of schema", () => {
  it("entityIndex rejects a number with the code core names INVALID_ENTITY_ID", () => {
    const caught = thrownBy(() => Reflect.apply(schema.entityIndex, undefined, [1]));
    expect(caught).toBeInstanceOf(schema.GwenError);
    if (!(caught instanceof schema.GwenError)) return;
    expect(caught.code).toBe("CORE:INVALID_ENTITY_ID");
    expect(caught.code).toBe(core.CoreErrorCodes.INVALID_ENTITY_ID);
    expect(caught.message).toContain("EntityId must be a bigint.");
  });

  it("entityGeneration rejects a number with the code core names INVALID_ENTITY_ID", () => {
    const caught = thrownBy(() => Reflect.apply(schema.entityGeneration, undefined, [1]));
    expect(caught).toBeInstanceOf(schema.GwenError);
    if (!(caught instanceof schema.GwenError)) return;
    expect(caught.code).toBe("CORE:INVALID_ENTITY_ID");
    expect(caught.code).toBe(core.CoreErrorCodes.INVALID_ENTITY_ID);
    expect(caught.message).toContain("EntityId must be a bigint.");
  });

  it("core re-exports the same entity functions", () => {
    expect(core.createEntityId).toBe(schema.createEntityId);
    expect(core.unpackEntityId).toBe(schema.unpackEntityId);
    expect(entityIndex).toBe(schema.entityIndex);
    expect(entityGeneration).toBe(schema.entityGeneration);
  });
});
