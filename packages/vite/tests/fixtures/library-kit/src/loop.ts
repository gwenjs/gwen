// A system with a row loop: the column read stays in it.
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const Spot = defineComponent({ name: "KitLoopSpot", schema: { x: Types.f32 } });

export const Walk = defineSystem(() => {
  const spots = useQuery([Spot]);
  onUpdate((dt) => {
    for (const chunk of spots) {
      for (let i = 0; i < chunk.count; i++) chunk.get(Spot).x[i] += dt;
    }
  });
});
