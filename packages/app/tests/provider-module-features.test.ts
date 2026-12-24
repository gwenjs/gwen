// A module of the build (camera2d, camera3d) extends `cameraRealClock` with a flag-less declaration.
// The feature is owned by the camera-core MODULE, which the build never loads when the user lists
// only camera2d. The provider row names that module, so the build reads its features, never its setup.
import { describe, expect, it } from "vitest";
import cameraCoreModule from "@gwenjs/camera-core/module";
import { defineGwenModule } from "@gwenjs/kit/module";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";
import type { GwenModuleEntry } from "../src/types.js";

const FLAG = "__GWEN_CAMERA_REAL_CLOCK__";
const EXTENDER_RULE = { call: "useCamera2D", from: "@gwenjs/camera2d", option: "clock" };
const CAMERA_CORE_USES = [
  {
    call: "useCamera",
    from: "@gwenjs/camera-core",
    option: "clock",
    value: "real",
    what: 'clock: "real"',
  },
  {
    call: "addCameraShake",
    from: "@gwenjs/camera-core",
    argument: 3,
    option: "clock",
    value: "real",
    what: 'clock: "real"',
  },
  { import: "setCameraClock", from: "@gwenjs/camera-core", what: "`setCameraClock`" },
];

/** What camera2d declares: a flag-less `cameraRealClock`, and its plugin that requires camera-core. */
const extender = defineGwenModule({
  meta: { name: "@gwenjs/camera2d" },
  features: [{ name: "cameraRealClock", uses: [EXTENDER_RULE] }],
  setup(_options, kit) {
    kit.addPlugin({
      src: "@gwenjs/camera2d",
      export: "Camera2DPlugin",
      requires: { plugins: ["camera-core"] },
    });
  },
});

/** The same extender, its `features` a function of its options. */
const extenderFn = defineGwenModule({
  meta: { name: "@gwenjs/camera2d" },
  features: () => [{ name: "cameraRealClock", uses: [EXTENDER_RULE] }],
  setup: extender.setup,
});

/** The real camera-core module, its setups counted. */
function counted() {
  let count = 0;
  const module = defineGwenModule({
    meta: cameraCoreModule.meta,
    features: cameraCoreModule.features ?? [],
    async setup(options, kit) {
      count += 1;
      await cameraCoreModule.setup(options, kit);
    },
  });
  return { module, setups: () => count };
}

/** The default modules that declare a feature. */
const DEFAULTS = ["@gwenjs/core:tween", "@gwenjs/renderer-core"];

/** The list of `app.features`, without the entries of the default modules. */
const listOf = (app: GwenApp) =>
  app.features.list().filter((entry) => !DEFAULTS.includes(entry.module));

interface Run {
  app: GwenApp;
  caught: unknown;
}

/** `setupModules` on a fresh default app: `modules` are `mods`, `features` the config's key. */
async function run(
  mods: readonly GwenModuleEntry[],
  features?: Record<string, boolean>,
): Promise<Run> {
  const app = new GwenApp();
  const config = resolveLoadedConfig({
    modules: [...mods],
    localModulesDir: false,
    ...(features === undefined ? {} : { features }),
  });
  const caught = await app.setupModules(config).then(
    () => undefined,
    (error: unknown) => error,
  );
  return { app, caught };
}

const EXTENDER_ENTRY = {
  name: "cameraRealClock",
  module: "@gwenjs/camera2d",
  required: false,
  uses: [EXTENDER_RULE],
  with: [],
  packages: [],
};
const CAMERA_CORE_ENTRY = {
  name: "cameraRealClock",
  module: "@gwenjs/camera-core",
  required: false,
  flag: FLAG,
  uses: CAMERA_CORE_USES,
  with: ["sceneStack"],
  packages: ["@gwenjs/camera-core"],
};

describe("provider module features", () => {
  it("a module that extends cameraRealClock builds without camera-core in modules", async () => {
    const { app, caught } = await run([extender]);
    expect(caught).toBeUndefined();
    expect(listOf(app)).toStrictEqual([EXTENDER_ENTRY, CAMERA_CORE_ENTRY]);
  });

  it("the provider module setup does not run: one camera-core declaration, no useXRCamera", async () => {
    const { app, caught } = await run([extender]);
    expect(caught).toBeUndefined();
    const sources = app.pluginDeclarations.map((declaration) => declaration.src);
    expect(sources.filter((src) => src === "@gwenjs/camera-core")).toHaveLength(1);
    expect(app.autoImports).not.toContainEqual({
      name: "useXRCamera",
      from: "@gwenjs/camera-core",
    });
  });

  it("features.cameraRealClock true is accepted when a module extends it", async () => {
    const { caught } = await run([extender], { cameraRealClock: true });
    expect(caught).toBeUndefined();
  });

  it("an extender with a features function builds without camera-core in modules", async () => {
    const { app, caught } = await run([extenderFn]);
    expect(caught).toBeUndefined();
    expect(listOf(app)).toStrictEqual([EXTENDER_ENTRY, CAMERA_CORE_ENTRY]);
  });

  it("camera-core in modules and an extender give one flagged entry and one setup", async () => {
    // The extender alone: the build reads the flagged entry from the provider row.
    const alone = await run([extender]);
    expect(alone.caught).toBeUndefined();
    const { module, setups } = counted();
    const { app, caught } = await run([module, extender]);
    expect(caught).toBeUndefined();
    // The user's module gives the same entry as the provider row, not a second one.
    expect(listOf(app)).toStrictEqual(listOf(alone.app).reverse());
    // Order of `modules`: camera-core first (a plugin that requires it may not come before it).
    expect(listOf(app)).toStrictEqual([CAMERA_CORE_ENTRY, EXTENDER_ENTRY]);
    expect(setups()).toBe(1);
    const sources = app.pluginDeclarations.map((declaration) => declaration.src);
    expect(sources.filter((src) => src === "@gwenjs/camera-core")).toHaveLength(1);
  });
});
