import type * as Root from "@gwenjs/vite";

const noGwenOptimizerPlugin: "gwenOptimizerPlugin" extends keyof typeof Root ? false : true = true;

const noGwenTransform: "gwenTransform" extends keyof typeof Root ? false : true = true;

const gwenAcceptsOptimizer: Root.GwenPluginOptions = { optimizer: { debug: true } };

const noComponentsDir: "componentsDir" extends keyof Exclude<
  NonNullable<Root.GwenViteOptions["optimizer"]>,
  boolean
>
  ? false
  : true = true;

const noTier: "tier" extends keyof Exclude<NonNullable<Root.GwenViteOptions["optimizer"]>, boolean>
  ? false
  : true = true;

export const memberOrShapePins = {
  noGwenOptimizerPlugin,
  noGwenTransform,
  gwenAcceptsOptimizer,
  noComponentsDir,
  noTier,
};
