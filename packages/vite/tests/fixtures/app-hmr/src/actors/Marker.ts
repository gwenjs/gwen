import { useEngine } from "@gwenjs/core";
import { defineActor, definePrefab, useEntityId } from "@gwenjs/core/actor";
import { Score } from "../components/Score";

export const Marker = defineActor(
  definePrefab([{ def: Score, defaults: { value: 0 } }]),
  (props: { tag: string }) => {
    const id = String(useEntityId());
    globalThis.__actorVersion = "v1";
    globalThis.__factoryEngine = useEngine();
    globalThis.__markerRuns = (globalThis.__markerRuns ?? 0) + 1;
    const byTag = globalThis.__markerByTag ?? {};
    byTag[props.tag] = id;
    globalThis.__markerByTag = byTag;
    const byId = globalThis.__markerTagById ?? {};
    byId[id] = props.tag;
    globalThis.__markerTagById = byId;
    globalThis.__markerId = id;
    return { label: props.tag };
  },
);
