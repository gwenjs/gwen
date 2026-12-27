import { useEngine } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { OrthographicCameraPrefab, setCameraFollow } from "@gwenjs/camera-core";
import { readCameraPose } from "@gwenjs/renderer-core";
import type { Drawn } from "../globals";

// `useCamera` and the physics composables are the auto-imports of the listed modules.
const Runner = defineActor(definePrefab([]), () => {
  useDynamicBody({ gravityScale: 0 });
  useSphereCollider({ radius: 10 });
  return {};
});

const Eye = defineActor(OrthographicCameraPrefab, () => {
  useCamera({ projection: "orthographic" });
  return {};
});

export const Main = defineScene("main", () => {
  const engine = useEngine();
  const runner = useActor(Runner);
  const eye = useActor(Eye);

  onEnter(() => {
    const id = runner.spawn({ at: [0, 0] });
    setCameraFollow(engine, eye.spawn(), id);
    const physics = engine.inject("physics2d");
    physics.setLinearVelocity(id, 120, 0);
    const transforms = engine.inject("transform:2d");
    const ref = transforms.track(id);
    const sample = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    const body = () => physics.getPosition(id)?.x ?? Number.NaN;

    const drawn: Drawn[] = [];
    let steps: number[] = [];
    let free: (() => void) | undefined;
    engine.hooks.hook("engine:update", (dt) => {
      if (dt > 0) steps.push(dt);
    });
    engine.hooks.hook("engine:render", () => {
      const camera = engine.inject("cameraManager").get("main");
      drawn.push({
        steps,
        pose: transforms.read(ref, sample) ? sample.x : Number.NaN,
        camera: camera ? readCameraPose(engine, camera)[0] : Number.NaN,
        body: body(),
      });
      steps = [];
    });
    globalThis.__rate = {
      drawn,
      body,
      hold: () => void (free = engine.time.holdSimulation()),
      release: () => free?.(),
    };
  });
});
