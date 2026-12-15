/**
 * `Types` is declared once, in `@gwenjs/schema`; core re-exports the same object.
 */

import { describe, expect, it } from "vitest";
import * as core from "@gwenjs/core";
import * as schema from "@gwenjs/schema";
// entityGeneration and entityIndex: the core module that re-exports them from schema.
import { entityGeneration, entityIndex } from "../../src/types/entity.ts";
import { Types, defineComponent } from "../../src/index";

describe("Types shared with schema", () => {
  it("Types is one object from schema and from core", () => {
    expect(schema.Types).toBeTypeOf("object");
    expect(Types).toBe(schema.Types);
  });

  it("every member of Types is the same descriptor from schema and from core", () => {
    expect(schema.Types).toBeTypeOf("object");
    const schemaTypes: Readonly<Record<string, unknown>> = schema.Types;
    const coreTypes = new Map(Object.entries(Types));
    const keys = Object.keys(Types);
    expect(keys).toHaveLength(15);
    for (const key of keys) {
      expect(schemaTypes[key]).toBeDefined();
      expect(schemaTypes[key]).toBe(coreTypes.get(key));
    }
  });

  it("a component defined with schema Types has the layout it has today", () => {
    expect(schema.Types).toBeTypeOf("object");
    const Body = defineComponent({
      name: "SharedTypesLayout",
      schema: {
        x: schema.Types.f32,
        y: schema.Types.f32,
        z: schema.Types.f32,
        alive: schema.Types.bool,
      },
    });
    expect(Body._byteSize).toBe(13);
    expect(Body._fields.map((field) => field.byteOffset)).toEqual([0, 4, 8, 12]);
    expect(Body._fields.map((field) => field.type)).toEqual(["f32", "f32", "f32", "bool"]);
  });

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
