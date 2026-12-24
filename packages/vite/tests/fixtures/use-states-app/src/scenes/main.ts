import { defineActor, definePrefab, useActor, useStates } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";

const Idler = defineActor(definePrefab([]), () => {
  useStates("idle", { idle: {} });
});

export const Main = defineScene("main", () => {
  const idler = useActor(Idler);
  onEnter(() => void idler.spawn());
});
