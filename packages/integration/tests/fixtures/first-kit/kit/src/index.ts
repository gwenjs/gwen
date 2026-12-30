import { emit } from "@gwenjs/core";
import { useSelf } from "@gwenjs/core/actor";
import { useService } from "@gwenjs/core/system";
import { definePlugin } from "@gwenjs/kit/plugin";
import { useSphereCollider } from "@gwenjs/physics2d";

/** The coins taken in one engine. */
export interface CoinPurse {
  readonly count: number;
  add(): void;
}

declare module "@gwenjs/schema" {
  interface GwenProvides {
    "coins:purse": CoinPurse;
  }
  interface GwenRuntimeHooks {
    "coins:taken": (count: number) => void;
  }
}

export const CoinsPlugin = /* @__PURE__ */ definePlugin(
  { provides: ["coins:purse"], options: { defaults: { worth: 1 } } },
  (options) => ({
    name: "coins",
    setup(engine) {
      let count = 0;
      engine.provide("coins:purse", {
        get count() {
          return count;
        },
        add: () => void (count += options.worth),
      });
    },
  }),
);

export function useCoins(): CoinPurse {
  return useService("coins:purse");
}

/** The rule of a coin, for an actor: a moving body that enters its circle takes it. */
export function useCoinPickup(radius: number): void {
  const coins = useCoins();
  const self = useSelf();
  useSphereCollider({ radius, sensor: true }).onEnter(() => {
    self.release();
    coins.add();
    emit("coins:taken", coins.count);
  });
}
