import { emit } from "@gwenjs/core";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { cadence, loot, sound, strike } from "./hoist-calls.effects";
import { Position, Velocity } from "./system-iteration.components";

export const Striker = defineSystem("bench-hoist-calls", () => {
  const q = useQuery([Position, Velocity]);
  onUpdate(() => {
    for (const chunk of q) {
      const { every, struck, tapped } = cadence;
      for (let i = 0; i < chunk.count; i++) {
        const row = chunk.get(Position).x[i] ?? 0;
        if (row % every === 1 % every) emit("hoist:hit", row);
        if (row % struck === 2) strike(row);
        if (row % tapped === 3) sound.tap(row);
        chunk.get(Position).y[i] = (chunk.get(Velocity).vy[i] ?? 0) + 1;
      }
    }
  });
});

/** A used value of an imported function on every row. */
export const Looter = defineSystem("bench-hoist-loot", () => {
  const q = useQuery([Position, Velocity]);
  onUpdate(() => {
    for (const chunk of q) {
      for (let i = 0; i < chunk.count; i++) {
        const row = chunk.get(Position).x[i] ?? 0;
        const bonus = loot(row);
        chunk.get(Position).y[i] = (chunk.get(Velocity).vy[i] ?? 0) + bonus;
      }
    }
  });
});
