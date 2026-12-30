import { expectTypeOf } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import type { AdjustedCamera, CameraAdjuster, CameraWaypoint } from "../../src/index.js";

// An adjuster writes the place and the rotation, not which camera it is nor its waypoint:
// `readonly` counts here.
expectTypeOf<Pick<AdjustedCamera, "cameraId" | "viewportId" | "waypoint">>().toEqualTypeOf<{
  readonly cameraId: EntityId;
  readonly viewportId: string;
  readonly waypoint: CameraWaypoint | undefined;
}>();
expectTypeOf<Omit<AdjustedCamera, "cameraId" | "viewportId" | "waypoint">>().toEqualTypeOf<{
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
}>();
expectTypeOf<Parameters<CameraAdjuster>>().toEqualTypeOf<[camera: AdjustedCamera]>();
