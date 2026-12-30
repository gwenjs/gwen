import { defineActor } from "@gwenjs/core/actor";
import { useBox } from "#gwen/visual";
import { useCoinPickup } from "./index.js";

export const Coin = /* @__PURE__ */ defineActor("coins:coin", () => {
  useBox({ w: 16, h: 16, color: "#fdd835", round: true });
  useCoinPickup(8);
});
