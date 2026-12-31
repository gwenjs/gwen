import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

declare const __GWEN_DEV__: boolean;

const Spot = defineComponent({ name: "OneSpot", schema: { x: Types.f32 } });
const Card = definePrefab([{ def: Spot, defaults: { x: 0 } }]);
const Shot = defineActor(Card, () => ({}));
const tuning = {};

export const OneTower = defineActor(Card, () => ({ shot: useActor(Shot) }), { ...tuning });
export const OneRoom = defineLayout(() => ({}));
export const OneMover = defineSystem(() => {
  const spots = useQuery([Spot]);
  onUpdate(() => {
    for (const chunk of spots) void chunk;
  });
});

async function* turns(): AsyncGenerator<number> {
  yield 1;
}

export const OneHall = defineScene("OneHall", () => {
  onEnter(async () => {
    await using door = { [Symbol.asyncDispose]: () => Promise.resolve() };
    for await (const turn of turns()) {
      if (__GWEN_DEV__) console.warn(turn, door);
    }
    await Promise.resolve();
  });
});
