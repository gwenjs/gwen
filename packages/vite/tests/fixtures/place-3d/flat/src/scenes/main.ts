/** One actor with no prefab, placed with two numbers: the build holds no 3D writer. */
import { defineActor, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";

const Rock = defineActor("place-3d-rock", () => {});

export const Main = defineScene("main", () => {
  const rocks = useActor(Rock);
  onEnter(() => void rocks.spawn({ at: [1, 2] }));
});
