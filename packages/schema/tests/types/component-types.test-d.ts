import { describe, expectTypeOf, it } from "vitest";
import type {
  ComponentBody,
  ComponentDef,
  ComponentDefinition,
  ComponentSchema,
  InferComponent,
  InferSchemaType,
  SchemaType,
  Types,
} from "@gwenjs/schema";

type Body = ComponentDefinition<{ pos: typeof Types.vec3; hp: typeof Types.f32 }>;

describe("component types in schema", () => {
  it("a plugin names the component types from schema alone", () => {
    expectTypeOf<InferSchemaType<typeof Types.vec3>>().toEqualTypeOf<{
      x: number;
      y: number;
      z: number;
    }>();
    expectTypeOf<InferSchemaType<typeof Types.bool>>().toEqualTypeOf<boolean>();
    expectTypeOf<SchemaType>().toEqualTypeOf<(typeof Types)[keyof typeof Types]>();
    expectTypeOf<ComponentSchema>().toEqualTypeOf<{ [field: string]: SchemaType }>();
    expectTypeOf<InferComponent<Body>>().toEqualTypeOf<{
      pos: { x: number; y: number; z: number };
      hp: number;
    }>();
    expectTypeOf<ComponentDef>().toEqualTypeOf<ComponentDefinition<ComponentSchema>>();
    expectTypeOf<ComponentBody<{ hp: typeof Types.f32 }>>().toHaveProperty("schema");
  });
});
