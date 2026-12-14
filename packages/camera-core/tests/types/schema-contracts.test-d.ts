import { describe, expectTypeOf, it } from "vitest";
import type { CameraState as RendererCameraState } from "@gwenjs/renderer-core";
import type { CameraState as SchemaCameraState } from "@gwenjs/schema";
import type { CameraState } from "../../src/index.js";

describe("schema contracts", () => {
  it("camera-core CameraState is the schema and renderer-core type", () => {
    expectTypeOf<CameraState>().toEqualTypeOf<SchemaCameraState>();
    expectTypeOf<CameraState>().toEqualTypeOf<RendererCameraState>();
  });
});
