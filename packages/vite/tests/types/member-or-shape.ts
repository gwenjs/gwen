/* oxlint-disable no-unused-vars -- type pins: the checker is the assertion */

import type * as Root from "@gwenjs/vite";

type Physics3DOptimizerMode = NonNullable<Root.GwenPhysics3DOptimizerOptions["mode"]>;

const _transformIsNotAPhysics3DOptimizerMode: "transform" extends Physics3DOptimizerMode
  ? never
  : true = true;

const _warnIsAPhysics3DOptimizerMode: "warn" extends Physics3DOptimizerMode ? true : never = true;

const _omittedPhysics3DOptimizerOptions: Root.GwenPhysics3DOptimizerOptions = {};

const _noGwenOptimizerPlugin: "gwenOptimizerPlugin" extends keyof typeof Root ? false : true = true;

const _noGwenTransform: "gwenTransform" extends keyof typeof Root ? false : true = true;

const _gwenAcceptsOptimizer: Root.GwenPluginOptions = { optimizer: { debug: true } };

const _noComponentsDir: "componentsDir" extends keyof Exclude<
  NonNullable<Root.GwenViteOptions["optimizer"]>,
  boolean
>
  ? false
  : true = true;

const _noTier: "tier" extends keyof Exclude<NonNullable<Root.GwenViteOptions["optimizer"]>, boolean>
  ? false
  : true = true;
