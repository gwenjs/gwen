import { defineActor } from "@gwenjs/core/actor";
import { useCoinPickup } from "coins-kit";
import { useBox } from "#gwen/visual";

export const MyCoin = defineActor("coin", () => {
  useBox({ w: 32, h: 32, color: "#8bc34a" });
  useCoinPickup(16);
});
