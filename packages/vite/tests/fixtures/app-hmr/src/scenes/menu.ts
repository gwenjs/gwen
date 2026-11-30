import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { CounterSystem } from "../systems/Counter";
import { Marker } from "../actors/Marker";
import { Hud } from "../layouts/Hud";
import { useActor, useLayout } from "@gwenjs/core/actor";

export const menu = defineScene("menu", () => {
  const marker = useActor(Marker);
  const hud = useLayout(Hud, { lazy: true });
  useSystem(CounterSystem());
  onEnter(async () => {
    globalThis.__sceneEnter = "v1";
    marker.spawnOnce();
    await hud.load();
  });
});
