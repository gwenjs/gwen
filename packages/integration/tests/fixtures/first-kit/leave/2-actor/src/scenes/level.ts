import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { Hero } from "../actors/Hero";
import { MyCoin } from "../actors/MyCoin";

export const level = defineScene("level", () => {
  const hero = useActor(Hero);
  const coin = useActor(MyCoin);
  onEnter(() => {
    hero.spawn();
    coin.spawn({ at: [80, 0] });
    coin.spawn({ at: [0, 200] });
  });
});
