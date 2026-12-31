import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { Cloud, Drop } from "@publish-kit/drops";
import { checked } from "../check";

export const level = defineScene("level", () => {
  const drop = useActor(Drop);
  const cloud = useActor(Cloud);
  onEnter(() => {
    drop.spawn();
    cloud.spawn();
    document.title = checked;
  });
});
