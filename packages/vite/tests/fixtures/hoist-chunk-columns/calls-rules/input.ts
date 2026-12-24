import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { Position, Velocity } from "./components";

declare const audio: { current?: { play(row: number): void } };
declare const sound: { tap(speed: number): void };
declare function emit(name: string, row: number): void;

export const Mover = defineSystem("Mover", () => {
  const q = useQuery([Position, Velocity]);
  onUpdate(() => {
    for (const chunk of q) {
      for (let i = 0; i < chunk.count; i++) {
        const pos = chunk.get(Position);
        if (i === 0) emit("far", i);
        audio.current?.play(i);
        sound.tap(chunk.get(Velocity).vx[i]);
        chunk.get(Position).x[i] += chunk.get(Velocity).vx[i];
        pos.y[i] = 0;
      }
    }
  });
});
