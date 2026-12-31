// The kit of the `gwenLibrary()` tests: every actor in this one file, as an author writes it.
import { defineComponent, Types } from "@gwenjs/core";
import { defineActor, defineLayout, definePrefab, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { defineSystem, onUpdate, useQuery } from "@gwenjs/core/system";

declare const __GWEN_DEV__: boolean;

export const Spot = defineComponent({ name: "KitSpot", schema: { x: Types.f32 } });
export const Card = definePrefab([{ def: Spot, defaults: { x: 0 } }]);

export const Bullet = defineActor(Card, () => ({}));
export const Gun = defineActor(Card, () => {
  const bulletHandle = useActor(Bullet);
  return { fire: () => bulletHandle.spawn() };
});
export const Lamp = defineActor(Card, () => ({}));
export const Room = defineLayout(() => {
  useActor(Lamp);
  return {};
});

export const Mover = defineSystem(() => {
  const spots = useQuery([Spot]);
  onUpdate(() => {
    for (const chunk of spots) void chunk;
  });
});

export const Hall = defineScene("Hall", () => {
  onEnter(async () => {
    await Promise.resolve();
  });
});

export function checkKit(kitValue: number): number {
  if (__GWEN_DEV__) {
    if (kitValue < 0) console.warn("kit dev check: negative value");
  }
  return kitValue;
}
