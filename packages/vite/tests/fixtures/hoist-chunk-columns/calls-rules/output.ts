import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";
import { Position, Velocity } from "./components";

declare const audio: { current?: { play(row: number): void } };
declare const sound: { tap(speed: number): void };
declare function emit(name: string, row: number): void;

const _gwen_q0 = [Position, Velocity];
export const Mover = defineSystem("Mover", () => {
  const q = useQuery(_gwen_q0);
  onUpdate(() => {
    for (const chunk of q) {
      let _gwen_c0;
      let _gwen_c1;
      for (let i = 0; i < chunk.count; i++) {
        const pos = (_gwen_c0 ??= chunk.get(Position));
        if (i === 0) emit("far", i), _gwen_c0 = _gwen_c1 = undefined;
        audio.current?.play(i), _gwen_c0 = _gwen_c1 = undefined;
        sound.tap(chunk.get(Velocity).vx[i]), _gwen_c0 = _gwen_c1 = undefined;
        (_gwen_c0 ??= chunk.get(Position)).x[i] += (_gwen_c1 ??= chunk.get(Velocity)).vx[i];
        pos.y[i] = 0;
      }
    }
  });
});
