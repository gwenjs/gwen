import type * as Root from "@gwenjs/vite";

type Physics3DOptimizerMode = NonNullable<Root.GwenPhysics3DOptimizerOptions["mode"]>;

const transformIsNotAPhysics3DOptimizerMode: "transform" extends Physics3DOptimizerMode
  ? never
  : true = true;

const warnIsAPhysics3DOptimizerMode: "warn" extends Physics3DOptimizerMode ? true : never = true;

const omittedPhysics3DOptimizerOptions: Root.GwenPhysics3DOptimizerOptions = {};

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
  transformIsNotAPhysics3DOptimizerMode,
  warnIsAPhysics3DOptimizerMode,
  omittedPhysics3DOptimizerOptions,
  noGwenOptimizerPlugin,
  noGwenTransform,
  gwenAcceptsOptimizer,
  noComponentsDir,
  noTier,
};
