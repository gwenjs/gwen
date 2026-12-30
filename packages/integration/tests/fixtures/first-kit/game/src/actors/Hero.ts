import { defineActor, onStart } from "@gwenjs/core/actor";
import { useBoxCollider, useDynamicBody } from "@gwenjs/physics2d";
import { useBox } from "#gwen/visual";

export const Hero = defineActor("hero", () => {
  useBox({ w: 24, h: 24, color: "#e53935" });
  const body = useDynamicBody({ gravityScale: 0, fixedRotation: true });
  useBoxCollider({ w: 24, h: 24 });
  onStart(() => body.setVelocity(100, 0));
});
