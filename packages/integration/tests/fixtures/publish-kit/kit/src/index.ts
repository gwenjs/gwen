import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, definePrefab, onStart, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import type { EntityId } from "@gwenjs/schema";

/** The drop an actor of the kit is. */
export type DropId = EntityId;

const Height = /* @__PURE__ */ defineComponent({ name: "drops:height", schema: { y: Types.f32 } });
const Body = /* @__PURE__ */ definePrefab([{ def: Height, defaults: { y: 10 } }]);

export const Drop = /* @__PURE__ */ defineActor(Body, () => ({}));

/** A cloud lets one drop fall: its actor needs `Drop`. */
export const Cloud = /* @__PURE__ */ defineActor(Body, () => {
  const drops = useActor(Drop);
  onStart(() => {
    drops.spawn();
  });
  return {};
});

/** A game that never imports it does not ship it. */
export const Puddle = /* @__PURE__ */ defineActor(Body, () => ({}));

export const Falling = /* @__PURE__ */ defineSystem(() => {
  const falling = useQuery([Height]);
  onUpdate((dt) => {
    for (const chunk of falling) {
      for (let i = 0; i < chunk.count; i++) chunk.get(Height).y[i] -= dt;
    }
  });
});

/** Which way a drop goes. A dev build warns on one that rises. */
export function fallOf(speed: number): "drops:falls" | "drops:rises" {
  if (__GWEN_DEV__ && speed < 0) console.warn("drops kit: a drop cannot rise");
  return speed < 0 ? "drops:rises" : "drops:falls";
}

/** Its drop falls once the scene has waited. */
export const Rain = /* @__PURE__ */ defineScene("drops:rain", () => {
  useActor(Drop);
  useSystem(Falling());
  onEnter(async () => {
    await Promise.resolve();
    useActor(Drop).spawn();
  });
});

/** A cloud in the sky. The scene does not name `Drop`: the cloud brings it. */
export const Sky = /* @__PURE__ */ defineScene("drops:sky", () => {
  const clouds = useActor(Cloud);
  onEnter(() => {
    clouds.spawn();
  });
});
