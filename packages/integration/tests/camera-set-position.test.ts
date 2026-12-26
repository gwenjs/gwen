/**
 * @file One `setPosition` of a `useCamera` handle to a far place is drawn there at the next
 * frame, with its zoom. Real `CameraSystem` and render host.
 */
import { afterEach, describe, expect, it } from "vitest";
import * as camera from "@gwenjs/camera-core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import {
  readCameraPose,
  RenderHostPlugin,
  ScreenPlugin,
  StaticSizeProvider,
  writeCameraViews,
  type RenderView,
} from "@gwenjs/renderer-core";
import { defineActor, useActor } from "#gwen/actor";

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

describe("camera setPosition", () => {
  it("a far setPosition is drawn next frame", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 60 });
    opened.push(handle);
    const { engine } = handle;
    await engine.use(RenderHostPlugin());
    await engine.use(
      ScreenPlugin({ sizeProvider: StaticSizeProvider({ width: 800, height: 600 }) }),
    );
    await engine.use(camera.CameraSystem());
    const Actor = defineActor("FarCamera", camera.OrthographicCameraPrefab, () =>
      camera.useCamera({ projection: "orthographic", viewport: "main" }),
    );
    await engine.use(Actor._plugin);
    await engine.startExternal();

    /** Per render: x, y, the width of the view, and the zoom `readCameraPose` gives. */
    const drawn: unknown[] = [];
    const slot: RenderView = {
      viewportId: "",
      eye: "none",
      viewMatrix: new Float32Array(16),
      projectionMatrix: new Float32Array(16),
      pixelRect: { x: 0, y: 0, width: 0, height: 0 },
    };
    engine.hooks.hook("engine:render", () => {
      const state = engine.inject("cameraManager").get("main");
      if (writeCameraViews(engine, [slot]) === 0 || state === undefined) return;
      const x = 0 - (slot.viewMatrix[12] ?? 0);
      const y = 0 - (slot.viewMatrix[13] ?? 0);
      const width = Math.round(2 / (slot.projectionMatrix[0] ?? 0));
      drawn.push([x + 0, y + 0, width, readCameraPose(engine, state)[6]]);
    });

    const actor = engine.run(() => useActor(Actor));
    actor.spawn();
    const cam = actor.get();
    cam?.setPosition(0, 0);
    for (let i = 0; i < 4; i += 1) await engine.advance(1 / 60);
    expect(drawn.at(-1)).toEqual([0, 0, 800, 1]);

    drawn.length = 0;
    cam?.setPosition(5000, 3000);
    cam?.setZoom(2);
    await engine.advance(1 / 60);
    expect(drawn).toEqual([[5000, 3000, 400, 2]]);
  });
});
