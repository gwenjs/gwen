import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { Score } from "../components/Score";

export const Marker = defineActor(definePrefab([{ def: Score, defaults: { value: 0 } }]), () => {
  globalThis.__actorVersion = "v1";
  globalThis.__markerId = String(useEntityId());
  return { label: "marker-v1" };
});
