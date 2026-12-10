import { describe, expectTypeOf, it } from "vitest";
import type {
  ComponentBody as SchemaComponentBody,
  ComponentDef as SchemaComponentDef,
  ComponentDefinition as SchemaComponentDefinition,
  ComponentSchema as SchemaComponentSchema,
  InferComponent as SchemaInferComponent,
  InferSchemaType as SchemaInferSchemaType,
  SchemaType as SchemaSchemaType,
  Types as SchemaTypes,
} from "@gwenjs/schema";

import type {
  ComponentBody,
  ComponentDefinition,
  ComponentSchema,
  InferComponent,
  InferSchemaType,
  SchemaType,
  Types,
} from "../../src/index";
import type { ComponentDef } from "../../src/system/runtime/define-system";

type Fields = {
  pos: typeof SchemaTypes.vec3;
  hp: typeof SchemaTypes.f32;
  ref: typeof SchemaTypes.entity;
};

describe("component types in core", () => {
  it("core component types equal the schema ones", () => {
    expectTypeOf<typeof Types>().toEqualTypeOf<typeof SchemaTypes>();
    expectTypeOf<SchemaType>().toEqualTypeOf<SchemaSchemaType>();
    expectTypeOf<ComponentSchema>().toEqualTypeOf<SchemaComponentSchema>();
    expectTypeOf<ComponentDef>().toEqualTypeOf<SchemaComponentDef>();
    expectTypeOf<ComponentDefinition<Fields>>().toEqualTypeOf<SchemaComponentDefinition<Fields>>();
    expectTypeOf<ComponentBody<Fields>>().toEqualTypeOf<SchemaComponentBody<Fields>>();
    expectTypeOf<InferSchemaType<typeof SchemaTypes.color>>().toEqualTypeOf<
      SchemaInferSchemaType<typeof SchemaTypes.color>
    >();
    expectTypeOf<InferComponent<ComponentDefinition<Fields>>>().toEqualTypeOf<
      SchemaInferComponent<SchemaComponentDefinition<Fields>>
    >();
  });
});
