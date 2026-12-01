import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { Marker } from "../actors/Marker";

export const GameScene = defineScene("Game", () => {
  const marker = useActor(Marker);
  onEnter(() => {
    marker.spawnOnce();
  });
});
