import { defineLayout, placeActor } from "@gwenjs/core/actor";
import { Marker } from "../actors/Marker";

export const Hud = defineLayout(() => {
  globalThis.__layoutVersion = "v1";
  return { marker: placeActor(Marker, { at: [0, 0], props: { tag: "layout" } }) };
});
