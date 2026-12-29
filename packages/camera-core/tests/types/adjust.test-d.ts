import { expectTypeOf } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import type { AdjustedCamera, CameraAdjuster } from "../../src/index.js";

// An adjuster writes the place and the rotation, not which camera it is: `readonly` counts here.
expectTypeOf<Pick<AdjustedCamera, "cameraId" | "viewportId">>().toEqualTypeOf<{
  readonly cameraId: EntityId;
  readonly viewportId: string;
}>();
expectTypeOf<Omit<AdjustedCamera, "cameraId" | "viewportId">>().toEqualTypeOf<{
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
}>();
expectTypeOf<Parameters<CameraAdjuster>>().toEqualTypeOf<[camera: AdjustedCamera]>();
