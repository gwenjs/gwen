import { emit } from "@gwenjs/core";
import { defineActor, useSelf } from "@gwenjs/core/actor";
import { useSphereCollider } from "@gwenjs/physics2d";
import { useBox } from "#gwen/visual";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "coins:taken": () => void;
  }
}

export const MyCoin = defineActor("coin", () => {
  useBox({ w: 32, h: 32, color: "#8bc34a" });
  const self = useSelf();
  useSphereCollider({ radius: 16, sensor: true }).onEnter(() => {
    self.release();
    emit("coins:taken");
  });
});
