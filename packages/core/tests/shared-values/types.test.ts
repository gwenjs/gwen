/**
 * `Types` is declared once, in `@gwenjs/schema`; core re-exports the same object.
 */

import { describe, expect, it } from "vitest";
import * as schema from "@gwenjs/schema";
import { Types, defineComponent } from "../../src/index";

describe("Types shared with schema", () => {
  it("Types is one object from schema and from core", () => {
    expect(schema.Types).toBeTypeOf("object");
    expect(Types).toBe(schema.Types);
  });

  it("every member of Types is the same descriptor from schema and from core", () => {
    expect(schema.Types).toBeTypeOf("object");
    const schemaTypes: Readonly<Record<string, unknown>> = schema.Types;
    const keys = Object.keys(Types);
    expect(keys).toHaveLength(15);
    for (const key of keys) {
      expect(schemaTypes[key]).toBeDefined();
      expect(schemaTypes[key]).toBe(Reflect.get(Types, key));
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
});
