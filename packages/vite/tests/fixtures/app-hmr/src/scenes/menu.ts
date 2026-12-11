import { useEngine } from "@gwenjs/core";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { CounterSystem } from "../systems/Counter";
import { Extra } from "../actors/Extra";
import { Marker } from "../actors/Marker";
import { Hud } from "../layouts/Hud";
import { useActor, useLayout } from "@gwenjs/core/actor";

export const menu = defineScene("menu", () => {
  const marker = useActor(Marker);
  const extra = useActor(Extra);
  const hud = useLayout(Hud, { lazy: true });
  useSystem(CounterSystem());
  onEnter(async () => {
    globalThis.__sceneEnter = "v1";
    marker.spawnOnce({ tag: "scene" });
    extra.spawnOnce();
    await hud.load();
    // The await above is rewritten to restore the engine context through `@gwenjs/core/bootstrap`.
    globalThis.__engineIdentity = useEngine() === globalThis.__factoryEngine;
  });
});
