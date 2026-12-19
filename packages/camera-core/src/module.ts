/**
 * @file GWEN Module for @gwenjs/camera-core.
 *
 * Register by package name in `gwen.config.ts`.
 *
 * ```ts
 * export default defineConfig({
 *   modules: ['@gwenjs/camera-core'],
 * })
 * ```
 */

import { defineGwenModule } from "@gwenjs/kit/module";

/** The option of a camera or a shake that puts it on real time. */
const REAL = { option: "clock", value: "real", what: 'clock: "real"' } as const;

export default defineGwenModule({
  meta: { name: "@gwenjs/camera-core" },
  // The real camera clock is a build feature of this module. It is on when a module of the build
  // writes `clock: "real"` on a camera composable or a shake, or uses `setCameraClock`, and
  // wherever a modal overlay can exist (`sceneStack`: such a scene makes real-clock cameras).
  features: [
    {
      name: "cameraRealClock",
      flag: "__GWEN_CAMERA_REAL_CLOCK__",
      with: ["sceneStack"],
      packages: ["@gwenjs/camera-core"],
      uses: [
        { call: "useCamera", from: "@gwenjs/camera-core", ...REAL },
        { call: "addCameraShake", from: "@gwenjs/camera-core", argument: 3, ...REAL },
        { call: "use2DCamera", from: "@gwenjs/camera2d", ...REAL },
        { call: "use3DCamera", from: "@gwenjs/camera3d", ...REAL },
        { call: "getCamera3dHandle", from: "@gwenjs/camera3d", ...REAL },
        { import: "setCameraClock", from: "@gwenjs/camera-core", what: "`setCameraClock`" },
      ],
    },
  ],
  async setup(_options, kit) {
    kit.addPlugin({ src: "@gwenjs/camera-core", export: "CameraCorePlugin" });

    kit.addAutoImports([
      { name: "useCamera", from: "@gwenjs/camera-core" },
      { name: "useXRCamera", from: "@gwenjs/camera-core" },
    ]);
  },
});
