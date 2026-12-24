import { defineActor, definePrefab, useActor, useSelf } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";

const Leaver = defineActor(definePrefab([]), () => {
  useSelf().release();
});

export const Main = defineScene("main", () => {
  const leaver = useActor(Leaver);
  onEnter(() => void leaver.spawn());
});
