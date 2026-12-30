import { defineActor, useSelf } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import { useCoins } from "coins-kit";
import { useBox } from "#gwen/visual";

export const Door = defineActor("door", () => {
  useBox({ w: 8, h: 48, color: "#6d4c41" });
  const coins = useCoins();
  const self = useSelf();
  onUpdate(() => {
    if (coins.count > 0) self.release();
  });
});
