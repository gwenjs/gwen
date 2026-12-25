import { useEngine } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import {
  useBoxCollider,
  useCapsuleCollider,
  useDynamicBody,
  useKinematicBody,
  useSphereCollider,
  useStaticBody,
} from "@gwenjs/physics2d";

const Box = defineActor(definePrefab([]), () => {
  useStaticBody();
  useBoxCollider({ w: 40, h: 40 });
  return {};
});

const Ball = defineActor(definePrefab([]), () => {
  useKinematicBody();
  useSphereCollider({ radius: 20 });
  return {};
});

const Pill = defineActor(definePrefab([]), () => {
  useStaticBody();
  useCapsuleCollider({ radius: 15, height: 70 });
  return {};
});

const Trigger = defineActor(definePrefab([]), () => {
  useStaticBody();
  useBoxCollider({ w: 40, h: 40, sensor: true });
  return {};
});

const Falling = defineActor(definePrefab([]), () => {
  useDynamicBody();
  useSphereCollider({ radius: 10 });
  return {};
});

export const Main = defineScene("main", () => {
  const engine = useEngine();
  const box = useActor(Box);
  const ball = useActor(Ball);
  const pill = useActor(Pill);
  const trigger = useActor(Trigger);
  const falling = useActor(Falling);

  onEnter(() => {
    // Moved and zoomed: a world point is at the screen centre + (point - (200, 100)) * 2.
    engine.inject("cameraManager").set("main", {
      viewportId: "main",
      active: true,
      priority: 0,
      worldTransform: { position: { x: 200, y: 100, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
      projection: { type: "orthographic", zoom: 2, near: -1, far: 1 },
    });
    box.spawn({ at: [100, 60] });
    ball.spawn({ at: [200, 60] });
    pill.spawn({ at: [300, 60] });
    trigger.spawn({ at: [400, 60] });
    globalThis.__overlay = {
      engine,
      drop: () => void engine.run(() => falling.spawn({ at: [200, 100] })),
    };
  });
});
