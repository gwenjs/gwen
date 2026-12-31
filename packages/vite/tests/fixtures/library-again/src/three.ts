import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineSystem } from "@gwenjs/core/system";

const Spot = defineComponent({ name: "ThreeSpot", schema: { x: Types.f32 } });
const Card = definePrefab([{ def: Spot, defaults: { x: 0 } }]);

// A default export and a wrapped call get no `deps`. The needed actor of the first is declared after.
export default defineActor(Card, () => ({ shot: useActor(Shot) }));
const Shot = defineActor(Card, () => ({}));

export const Wrapped = defineActor(Card, () => ({ shot: useActor(Shot) })) satisfies object;
export const Cast = defineActor(Card, () => ({ shot: useActor(Shot) }), {}) as object;
export const WrappedCard = definePrefab([]) satisfies object;

// Inside a function the bundle keeps `const`, which the system and layout units read.
export function parts(): object[] {
  const Hall = defineSystem(() => {}) satisfies object;
  const Nook = defineLayout(() => ({})) satisfies object;
  return [Hall, Hall, Nook, Nook];
}
