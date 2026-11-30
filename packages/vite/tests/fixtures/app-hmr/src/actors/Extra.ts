import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";

export const Extra = defineActor(definePrefab([]), () => {
  globalThis.__extraId = String(useEntityId());
  globalThis.__extraRuns = (globalThis.__extraRuns ?? 0) + 1;
  return {};
});
