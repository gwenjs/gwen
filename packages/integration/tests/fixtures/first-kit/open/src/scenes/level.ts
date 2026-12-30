import { useHook } from "@gwenjs/core";
import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { Coin } from "coins-kit/coin";
import { Score } from "coins-kit/score";
import { Door } from "../actors/Door";
import { Hero } from "../actors/Hero";

/** What the game heard from the kit. */
export const heard: number[] = [];

export const level = defineScene("level", () => {
  const hero = useActor(Hero);
  const coin = useActor(Coin);
  const door = useActor(Door);
  const score = useActor(Score);
  useHook("coins:taken", (count) => heard.push(count));
  onEnter(() => {
    hero.spawn();
    coin.spawn({ at: [80, 0] });
    door.spawn({ at: [200, -60] });
    score.spawn();
  });
});
