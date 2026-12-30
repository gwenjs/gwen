import { useHook } from "@gwenjs/core";
import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { useHudText } from "#gwen/hud";
import { Hero } from "../actors/Hero";
import { MyCoin } from "../actors/MyCoin";

export const level = defineScene("level", () => {
  const hero = useActor(Hero);
  const coin = useActor(MyCoin);
  const text = useHudText("score", "top-left");
  let taken = 0;
  text.set("0");
  useHook("coins:taken", () => text.set(String((taken += 1))));
  onEnter(() => {
    hero.spawn();
    coin.spawn({ at: [60, 0] });
    coin.spawn({ at: [120, 0] });
  });
});
