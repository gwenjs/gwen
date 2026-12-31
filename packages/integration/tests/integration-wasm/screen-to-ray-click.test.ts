/**
 * @file A click on a cube hits it: the ray of `screenToRay`, given to `castRay` of the real
 * physics3d engine. The pixel of the click comes from the matrices of `writeCameraViews`, on a
 * viewport that does not start at 0,0.
 */
import { describe, expect, it } from "vitest";
import * as camera from "@gwenjs/camera-core";
import { createRealEngine } from "@gwenjs/core/testing";
import type { Vec3 } from "@gwenjs/math";
import { Physics3DPlugin, useBoxCollider, useStaticBody } from "@gwenjs/physics3d";
import * as renderer from "@gwenjs/renderer-core";
import type { RenderView } from "@gwenjs/renderer-core";
import { defineActor, definePrefab, useActor, useTransform3D } from "#gwen/actor";

const DT = 1 / 60;
const CUBE = { x: 2, y: 1, z: -4 };

const Cube = defineActor("ClickedCube", definePrefab([]), () => {
  useTransform3D().setPosition(CUBE.x, CUBE.y, CUBE.z);
  useStaticBody();
  useBoxCollider({ w: 1, h: 1, d: 1 });
  return {};
});

const Eye = defineActor("ClickCamera", camera.PerspectiveCameraPrefab, () => {
  const lens = camera.useCamera({ projection: "perspective", viewport: "main" });
  lens.setPosition(8, 5, 6);
  lens.setRotation(-0.3, 0.55, 0.1);
  return {};
});

/** `m * v`, column-major. */
function apply(m: Float32Array, v: readonly number[]): number[] {
  return [0, 1, 2, 3].map((row) =>
    [0, 1, 2, 3].reduce((sum, col) => sum + (m[col * 4 + row] ?? 0) * (v[col] ?? 0), 0),
  );
}

/** The pixel of the game where a renderer draws `point` with `view` (density 1). */
function pixelOf(view: RenderView, point: Vec3): { x: number; y: number } {
  const clip = apply(view.projectionMatrix, apply(view.viewMatrix, [point.x, point.y, point.z, 1]));
  const [cx = 0, cy = 0, , w = 1] = clip;
  const rect = view.pixelRect;
  return {
    x: rect.x + ((cx / w + 1) / 2) * rect.width,
    y: rect.y + ((1 - cy / w) / 2) * rect.height,
  };
}

describe("screenToRay with physics3d", () => {
  it("a click on a cube hits it, beside it misses", async () => {
    expect(renderer.screenToRay).toBeTypeOf("function");
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
    try {
      const { engine } = handle;
      await engine.use(
        renderer.RenderHostPlugin({
          viewports: { main: { x: 0.25, y: 0.2, width: 0.5, height: 0.6 } },
        }),
      );
      await engine.use(
        renderer.ScreenPlugin({
          sizeProvider: renderer.StaticSizeProvider({ width: 800, height: 600 }),
        }),
      );
      await engine.use(camera.CameraSystem());
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 }, maxEntities: 64 }));
      await engine.use(Cube.plugin);
      await engine.use(Eye.plugin);
      await handle.advance(1, DT);
      const cube = engine.run(() => useActor(Cube).spawn());
      engine.run(() => useActor(Eye).spawn());
      await handle.advance(2, DT);

      const view: RenderView = {
        viewportId: "",
        eye: "none",
        viewMatrix: new Float32Array(16),
        projectionMatrix: new Float32Array(16),
        pixelRect: { x: 0, y: 0, width: 0, height: 0 },
      };
      expect(renderer.writeCameraViews(engine, [view])).toBe(1);
      expect(view.pixelRect).toEqual({ x: 200, y: 120, width: 400, height: 360 });
      /** What a click on the pixel where `point` is drawn hits. */
      const click = (point: Vec3) => {
        const pixel = pixelOf(view, point);
        const ray = engine.run(() => renderer.screenToRay(pixel.x, pixel.y));
        return engine.inject("physics3d").castRay(ray.origin, ray.direction, 100);
      };

      expect(click(CUBE)?.entity).toBe(cube);
      // Near a face, still on the cube; well past it, off it.
      expect(click({ x: CUBE.x + 0.35, y: CUBE.y + 0.35, z: CUBE.z + 0.5 })?.entity).toBe(cube);
      expect(click({ x: CUBE.x + 2, y: CUBE.y, z: CUBE.z })).toBeNull();
      expect(click({ x: CUBE.x, y: CUBE.y - 2, z: CUBE.z })).toBeNull();
    } finally {
      await handle.dispose();
    }
  });
});
