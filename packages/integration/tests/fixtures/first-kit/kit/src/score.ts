import { useHook } from "@gwenjs/core";
import { defineActor } from "@gwenjs/core/actor";
import { useHudText } from "#gwen/hud";

export const Score = /* @__PURE__ */ defineActor("coins:score", () => {
  const text = useHudText("coins", "top-right");
  text.set("0");
  useHook("coins:taken", (count) => text.set(String(count)));
});
