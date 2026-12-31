// Two systems with a row loop: one with no call, one with a call before its column read.
import { defineComponent, Types } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

const LoopSpot = defineComponent({ name: "KitLoopSpot", schema: { x: Types.f32 } });
const seen: number[] = [];

export const Walk = defineSystem(() => {
  const kitSpots = useQuery([LoopSpot]);
  onUpdate((dt) => {
    for (const chunk of kitSpots) {
      for (let i = 0; i < chunk.count; i++) chunk.get(LoopSpot).x[i] += dt;
    }
  });
});

export const Tell = defineSystem(() => {
  const kitSpots = useQuery([LoopSpot]);
  onUpdate(() => {
    for (const chunk of kitSpots) {
      for (let i = 0; i < chunk.count; i++) {
        seen.push(i);
        chunk.get(LoopSpot).x[i] += 1;
      }
    }
  });
});
