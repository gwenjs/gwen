// packages/camera-core/tests/camera-clock-feature.test.ts
/**
 * @file The camera-core module owns the build feature `cameraRealClock`. A real `gwen()` build of a
 * temp game that lists the real module turns the flag on for each use of the real clock and off for
 * none. Both `cameraRealClock` and `sceneStack` set to false make a use a build error.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "@gwenjs/vite";

/** A build that never ends fails by this timeout. */
const TIMEOUT = 60_000;
const MODULE = pathToFileURL(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/module.ts"),
).href;

const roots: string[] = [];

/** One flag of the build, as the game reads it. */
interface Report {
  REAL: boolean;
  STACK: boolean;
}

function write(root: string, rel: string, code: string): void {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
}

/**
 * A game of its own: `gwen.config.ts` lists the real camera-core module, the camera packages are
 * stubs that only export the names the game imports.
 */
function game(config: string, source: string): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-camera-clock-")));
  roots.push(root);
  write(root, "package.json", `{ "name": "game", "type": "module" }`);
  write(root, "gwen.config.ts", config);
  const stub = (name: string, exports: string, entry = "index.js"): void => {
    write(
      root,
      `node_modules/${name}/package.json`,
      JSON.stringify({
        name,
        type: "module",
        exports: { ".": `./${entry}`, "./module": "./module.mjs" },
      }),
    );
    write(root, `node_modules/${name}/${entry}`, exports);
    write(
      root,
      `node_modules/${name}/module.mjs`,
      `export default { meta: { name: "${name}" } };\n`,
    );
  };
  stub(
    "@gwenjs/camera-core",
    "export const useCamera = (o) => o;\nexport const addCameraShake = (...a) => a;\nexport const setCameraClock = (...a) => a;\n",
  );
  // The module of camera-core is the real one: it is the module under test.
  write(
    root,
    "node_modules/@gwenjs/camera-core/module.mjs",
    `export { default } from "${MODULE}";\n`,
  );
  write(
    root,
    "node_modules/@gwenjs/core/package.json",
    `{ "name": "@gwenjs/core", "type": "module" }`,
  );
  write(
    root,
    "node_modules/@gwenjs/core/scene.js",
    "export const defineScene = (name, setup, options) => ({ name, setup, options });\n",
  );
  stub("@gwenjs/camera2d", "export const use2DCamera = (o) => o;\n");
  stub(
    "@gwenjs/camera3d",
    "export const use3DCamera = (o) => o;\nexport const getCamera3dHandle = (o) => o;\n",
  );
  write(
    root,
    "src/flags.js",
    [
      `const REAL = typeof __GWEN_CAMERA_REAL_CLOCK__ !== "undefined" ? __GWEN_CAMERA_REAL_CLOCK__ : true;`,
      `const STACK = typeof __GWEN_SCENE_STACK__ !== "undefined" ? __GWEN_SCENE_STACK__ : true;`,
      `export const report = () => ({ REAL, STACK });`,
    ].join("\n"),
  );
  write(root, "src/game.ts", source);
  write(root, "src/main.ts", `export { report } from "./flags.js";\nimport "./game.ts";\n`);
  return root;
}

/** Builds the game with the plugins of `gwen()` and gives what the game reads, or the failure. */
async function built(root: string): Promise<Report | Error> {
  const outDir = path.join(root, "dist");
  try {
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: gwen(),
      build: {
        outDir,
        minify: false,
        lib: { entry: path.join(root, "src/main.ts"), formats: ["es"], fileName: "out" },
      },
    });
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
  const loaded: unknown = await import(pathToFileURL(path.join(outDir, "out.js")).href);
  if (typeof loaded !== "object" || loaded === null || !("report" in loaded)) {
    return new Error("the bundle has no report");
  }
  if (typeof loaded.report !== "function") return new Error("report is not a function");
  const report: Report = loaded.report();
  return report;
}

const CONFIG = `export default { modules: ["@gwenjs/camera-core"] };\n`;
const imports = (names: string, from: string): string => `import { ${names} } from "${from}";\n`;

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("module feature cameraRealClock", { timeout: TIMEOUT }, () => {
  it("gwen build reports the flag per use", async () => {
    const uses: Record<string, string> = {
      none: `${imports("useCamera", "@gwenjs/camera-core")}export const c = useCamera({ projection: "orthographic" });\n`,
      "useCamera real": `${imports("useCamera", "@gwenjs/camera-core")}export const c = useCamera({ clock: "real" });\n`,
      "useCamera sim": `${imports("useCamera", "@gwenjs/camera-core")}export const c = useCamera({ clock: "sim" });\n`,
      "shake real": `${imports("addCameraShake", "@gwenjs/camera-core")}export const s = (e: unknown) => addCameraShake(e, 1, 1, { clock: "real" });\n`,
      setCameraClock: `${imports("setCameraClock", "@gwenjs/camera-core")}export const s = setCameraClock;\n`,
      "use2DCamera real": `${imports("use2DCamera", "@gwenjs/camera2d")}export const c = use2DCamera({ clock: "real" });\n`,
      "use3DCamera real": `${imports("use3DCamera", "@gwenjs/camera3d")}export const c = use3DCamera({ clock: "real" });\n`,
      "getCamera3dHandle real": `${imports("getCamera3dHandle", "@gwenjs/camera3d")}export const c = getCamera3dHandle({ clock: "real" });\n`,
      "modal scene": `${imports("defineScene", "@gwenjs/core/scene")}export const Pause = defineScene("Pause", () => {}, { overlay: "modal" });\n`,
    };
    const reports: Record<string, Report | Error> = {};
    for (const [name, source] of Object.entries(uses)) {
      reports[name] = await built(game(CONFIG, source));
    }

    const on = { REAL: true };
    const off = { REAL: false };
    expect(reports["none"]).toMatchObject(off);
    expect(reports["useCamera sim"]).toMatchObject(off);
    expect(reports["useCamera real"]).toMatchObject(on);
    expect(reports["shake real"]).toMatchObject(on);
    expect(reports["setCameraClock"]).toMatchObject(on);
    expect(reports["use2DCamera real"]).toMatchObject(on);
    expect(reports["use3DCamera real"]).toMatchObject(on);
    expect(reports["getCamera3dHandle real"]).toMatchObject(on);
    expect(reports["modal scene"]).toMatchObject({ REAL: true, STACK: true });
  });

  it("both flags false fails with VITE:FEATURE_OFF, file and line", async () => {
    const config = `export default { modules: ["@gwenjs/camera-core"], features: { cameraRealClock: false, sceneStack: false } };\n`;
    const source = `${imports("useCamera", "@gwenjs/camera-core")}\nexport const c = useCamera({ clock: "real" });\n`;
    const failure = await built(game(config, source));

    expect(failure).toBeInstanceOf(Error);
    const text = failure instanceof Error ? failure.message : "";
    const codes = failure instanceof Error && "errors" in failure ? failure.errors : [];
    expect(String(failure instanceof Error && "code" in failure ? failure.code : codes)).toContain(
      "VITE:FEATURE_OFF",
    );
    expect(text).toContain('game.ts:3 uses clock: "real"');
  });
});
