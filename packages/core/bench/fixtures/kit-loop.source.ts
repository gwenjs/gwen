/** The systems of a kit: `kit-loop.kit.ts` and `kit-loop.game.ts` are written from this file. */
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { visit } from "./kit-loop.effects";
import { Position, Velocity } from "./system-iteration.components";

/** A row loop with no call. */
export const Glide = defineSystem("bench-kit-glide", () => {
  const q = useQuery([Position, Velocity]);
  onUpdate((dt) => {
    for (const chunk of q) {
      for (let i = 0; i < chunk.count; i++) {
        const vx = chunk.get(Velocity).vx[i] ?? 0;
        const vy = chunk.get(Velocity).vy[i] ?? 0;
        chunk.get(Position).x[i] = (chunk.get(Position).x[i] ?? 0) + vx * dt;
        chunk.get(Position).y[i] = (chunk.get(Position).y[i] ?? 0) + vy * dt;
      }
    }
  });
});

/** A row loop with a call between the read and the write of a row. */
export const Visit = defineSystem("bench-kit-visit", () => {
  const q = useQuery([Position, Velocity]);
  onUpdate(() => {
    for (const chunk of q) {
      for (let i = 0; i < chunk.count; i++) {
        const row = chunk.get(Position).x[i] ?? 0;
        visit(row);
        chunk.get(Position).y[i] = (chunk.get(Velocity).vy[i] ?? 0) + 1;
      }
    }
  });
});
