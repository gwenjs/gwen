import { useEngine } from "@gwenjs/core";
import { defineActor, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";

// The physics composables are the auto-imports of the physics2d module.
/** Two rays: one to the right into the box, one that misses, down and to the right. */
const Rays = defineActor(definePrefab([]), () => {
  useRaycast({ origin: () => ({ x: 20, y: 60 }), direction: { x: 1, y: 0 } });
  const from = () => ({ x: 200, y: 100 });
  useRaycast({ origin: from, direction: { x: 3, y: 4 }, maxDist: 1e30 });
  return {};
});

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

/** A triangle, turned a quarter. */
const Wedge = defineActor(definePrefab([]), () => {
  useKinematicBody({ initialPosition: { x: 30, y: 220 }, initialRotation: Math.PI / 2 });
  usePolygonCollider({
    points: [
      { x: -40, y: -10 },
      { x: 40, y: -10 },
      { x: 10, y: 30 },
    ],
  });
  return {};
});

/** An open line: nothing joins its two ends. */
const Ground = defineActor(definePrefab([]), () => {
  useStaticBody();
  usePolylineCollider({
    points: [
      { x: -40, y: -20 },
      { x: -20, y: 20 },
      { x: 20, y: 20 },
      { x: 40, y: -20 },
    ],
  });
  return {};
});

export const Main = defineScene("main", () => {
  const engine = useEngine();
  const box = useActor(Box);
  const ball = useActor(Ball);
  const pill = useActor(Pill);
  const trigger = useActor(Trigger);
  const falling = useActor(Falling);
  const rays = useActor(Rays);
  const wedge = useActor(Wedge);
  const ground = useActor(Ground);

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
    wedge.spawn();
    ground.spawn({ at: [410, 220] });
    globalThis.__overlay = {
      engine,
      drop: () => void engine.run(() => falling.spawn({ at: [200, 100] })),
      cast: () => void engine.run(() => rays.spawn()),
    };
  });
});
