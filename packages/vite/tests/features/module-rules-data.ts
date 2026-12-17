// What three modules declare, as the rules `declaredUses` reads. The plugin knows none of these
// names: they live in the tests only.
import type { DeclaredRule } from "../../src/features/names.js";

/** `playSound` reads its second argument; `AudioPlugin` reads every argument. */
export const AUDIO_RULES: readonly DeclaredRule[] = [
  {
    feature: "audioTimeScale",
    module: "@gwenjs/audio",
    packages: [],
    rule: { call: "playSound", from: "@gwenjs/audio", argument: 1, option: "followTimeScale" },
  },
  {
    feature: "audioTimeScale",
    module: "@gwenjs/audio",
    packages: [],
    rule: { call: "AudioPlugin", from: "@gwenjs/audio", option: "followTimeScale" },
  },
];

/** `useCamera` counts only the literal `"real"`; `setCameraClock` counts on any use. */
export const CAMERA_RULES: readonly DeclaredRule[] = [
  {
    feature: "cameraRealClock",
    module: "@gwenjs/camera2d",
    packages: ["@gwenjs/camera-core"],
    rule: { call: "useCamera", from: "@gwenjs/camera2d", option: "clock", value: "real" },
  },
  {
    feature: "cameraRealClock",
    module: "@gwenjs/camera2d",
    packages: ["@gwenjs/camera-core"],
    rule: { import: "setCameraClock", from: "@gwenjs/camera2d" },
  },
];

/** No flag: the assets module adds a way to turn an engine feature on. */
export const ASSETS_RULES: readonly DeclaredRule[] = [
  {
    feature: "scenePreload",
    module: "@gwenjs/assets",
    packages: [],
    rule: { import: "useAsset", from: "@gwenjs/assets", what: "`useAsset()`" },
  },
];

export const ALL_RULES: readonly DeclaredRule[] = [
  ...AUDIO_RULES,
  ...CAMERA_RULES,
  ...ASSETS_RULES,
];
