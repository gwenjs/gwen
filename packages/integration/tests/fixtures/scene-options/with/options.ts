import type { GwenSceneOptions } from "@gwenjs/schema";

/** `true` when the object literal type `T` would compile as a `GwenSceneOptions` literal. */
type AcceptedLiteral<T> = T extends GwenSceneOptions
  ? [Exclude<keyof T, keyof GwenSceneOptions>] extends [never]
    ? true
    : false
  : false;

export const options: GwenSceneOptions = {
  overlay: "modal",
  freezeCoveredUi: true,
  assets: "keep",
};

export const accepted: [
  AcceptedLiteral<{ overlay: "modal"; freezeCoveredUi: true; assets: "keep" }>,
  AcceptedLiteral<{ assets: "release" }>,
] = [true, true];

export const refused: [
  AcceptedLiteral<{ assets: "drop" }>,
  AcceptedLiteral<{ freezeCoveredUi: "yes" }>,
  AcceptedLiteral<{ unknownKey: true }>,
] = [false, false, false];
