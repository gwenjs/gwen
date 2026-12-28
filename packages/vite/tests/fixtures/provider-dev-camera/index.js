/**
 * Stands for a camera package: it writes a camera at x = 100 through `@gwenjs/camera-core`, then
 * draws an actor of the world origin from the camera the camera system gives.
 */
import { definePlugin } from "@gwenjs/kit/plugin";
import { Camera, setCameraViewport } from "@gwenjs/camera-core";

export const CameraProbePlugin = definePlugin(() => ({
  name: "provider-dev:camera",
  setup(engine) {
    const id = engine.createEntity();
    engine.addComponent(id, Camera, {
      active: 1,
      priority: 0,
      x: 100,
      y: 0,
      z: 0,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      projectionType: 0,
      zoom: 1,
      fov: 0,
      near: 0.1,
      far: 1000,
    });
    setCameraViewport(engine, id, "main");

    const origin = document.createElement("div");
    origin.dataset.origin = "";
    origin.style.cssText = "position:fixed;top:0;width:8px;height:8px";
    document.body.append(origin);
    const cameras = engine.inject("cameraManager");
    let frames = 0;
    engine.hooks.hook("engine:render", () => {
      const x = cameras.get("main")?.worldTransform.position.x;
      frames += 1;
      globalThis.__providerDevFrames = frames;
      globalThis.__providerDevCameraX = x ?? null;
      // With no camera a 2D layer shows the world origin at the centre, as the real renderers do.
      origin.style.left = `${window.innerWidth / 2 - (x ?? 0)}px`;
    });
  },
}));
