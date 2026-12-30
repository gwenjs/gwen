import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { Coin } from "coins-kit/coin";
import { Hero } from "../actors/Hero";

export const level = defineScene("level", () => {
  const hero = useActor(Hero);
  const coin = useActor(Coin);
  onEnter(() => {
    hero.spawn();
    coin.spawn({ at: [80, 0] });
    coin.spawn({ at: [0, 200] });
  });
});
