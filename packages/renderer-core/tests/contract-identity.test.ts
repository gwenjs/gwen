import { describe, expectTypeOf, it } from "vitest";
import type { CameraState, RenderView, SurfaceRendererService } from "@gwenjs/renderer-core";
import type {
  CameraState as SchemaCameraState,
  RenderView as SchemaRenderView,
  SurfaceRendererService as SchemaSurfaceRendererService,
} from "@gwenjs/schema";

describe("contract identity", () => {
  it("renderer-core RenderView, SurfaceRendererService and CameraState are the schema types", () => {
    expectTypeOf<RenderView>().toEqualTypeOf<SchemaRenderView>();
    expectTypeOf<SurfaceRendererService>().toEqualTypeOf<SchemaSurfaceRendererService>();
    expectTypeOf<CameraState>().toEqualTypeOf<SchemaCameraState>();
  });
});
