/** A pooled actor whose prefab has an `init`: both variants build this same code. */
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, defineActorPool, definePrefab, useActorPool } from "@gwenjs/core/actor";
import { onEnter } from "@gwenjs/core/scene";

const Shot = defineComponent({ name: "Pose3dShot", schema: { v: Types.f32 }, defaults: { v: 0 } });

const Placed = definePrefab([Shot], { init: (_props: void, set) => set.at3d(1, 2, 3) });

const Bullet = defineActor("pose-3d-bullet", Placed, () => {});

const Bullets = defineActorPool(Bullet, { size: 2 });

export function setup(): void {
  const pool = useActorPool(Bullets);
  onEnter(() => {
    pool.release(pool.acquire());
  });
}
