// gwen:features — a `method` rule on the real `@gwenjs/camera-core`: a production build of a game,
// run in node on the real WASM, then paused. A handle of another package calls `addCameraShake`.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ModuleFeatureInput } from "../../src/features/names.js";
import { ENGINE_ENTRY_ROWS } from "../../src/pipeline/engine-entries.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";
import { build } from "../isolated-server.js";

const TIMEOUT = 60_000;
const FEATURE = "cameraRealClock";
const PACKAGES = ["app", "camera-core", "core", "kit", "math", "renderer-core", "schema"];

const folderOf = (name: string): string =>
  fileURLToPath(new URL(`../../../${name}`, import.meta.url));

/** The handle package of a renderer: it declares the rule and shakes through camera-core. */
const HANDLE: ModuleFeatureInput = {
  name: FEATURE,
  module: "@demo/viewer",
  required: false,
  uses: [{ method: "shake", option: "clock", value: "real", argument: 1 }],
  with: [],
  packages: [],
};

/** The feature as the real camera-core module declares it. */
async function cameraFeature(): Promise<ModuleFeatureInput> {
  const file = path.join(folderOf("camera-core"), "dist", "module.js");
  const loaded: { default: { features: Omit<ModuleFeatureInput, "module" | "required">[] } } =
    await import(pathToFileURL(file).href);
  const [feature] = loaded.default.features;
  if (feature === undefined) throw new Error("camera-core declares no feature");
  return { ...feature, module: "@gwenjs/camera-core", required: false };
}

/** A game with one camera: `body` runs while the simulation is held. */
const game = (body: string): string => `import { createEngine } from "@gwenjs/core/node";
import { Camera, CameraCorePlugin, setCameraViewport } from "@gwenjs/camera-core";
import { RenderHostPlugin, ScreenPlugin } from "@gwenjs/renderer-core";
import { viewerOf } from "@demo/viewer";
const engine = await createEngine({ maxEntities: 8 });
try {
  await engine.use(RenderHostPlugin());
  await engine.use(ScreenPlugin({}));
  engine.inject("viewportManager").set("main", { x: 0, y: 0, width: 1, height: 1 });
  await engine.use(CameraCorePlugin());
  const id = engine.createEntity();
  engine.addComponent(id, Camera, { active: 1, priority: 0, projectionType: 0, zoom: 1, fov: 0, near: 0.1, far: 1000, x: 0, y: 0, z: 0, rotX: 0, rotY: 0, rotZ: 0 });
  setCameraViewport(engine, id, "main");
  const camera = viewerOf(engine, id);
  engine.time.holdSimulation("game");
  ${body}
  const xs = [];
  for (let frame = 0; frame < 5; frame += 1) {
    await engine.advance(1 / 60);
    xs.push(engine.inject("cameraManager").get("main").worldTransform.position.x);
  }
  console.log(JSON.stringify({ moved: new Set(xs).size > 1 }));
} finally {
  await engine.stop();
}
`;

const SHAKE = `camera.shake(1, { clock: "real" });`;

let root = "";
let run = 0;
const write = (rel: string, code: string): void => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, code);
};

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-method-camera-")));
  fs.mkdirSync(path.join(root, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of PACKAGES) {
    fs.symlinkSync(folderOf(name), path.join(root, "node_modules", "@gwenjs", name), "dir");
  }
  // `@gwenjs/core/node` looks for the wasm next to its own folder: `<dist>/../wasm`.
  fs.symlinkSync(path.join(folderOf("core"), "wasm"), path.join(root, "wasm"), "dir");
  write("package.json", `{ "name": "game", "type": "module" }`);
  write("node_modules/@demo/viewer/package.json", `{ "name": "@demo/viewer", "type": "module" }`);
  write(
    "node_modules/@demo/viewer/index.js",
    [
      `import { addCameraShake } from "@gwenjs/camera-core";`,
      `export const viewerOf = (engine, id) => ({`,
      `  shake: (intensity, opts) => addCameraShake(engine, id, intensity, opts),`,
      `});`,
      ``,
    ].join("\n"),
  );
});
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** Builds the game for production and runs it in node. */
async function play(body: string): Promise<{ flag: boolean | undefined; seen: unknown }> {
  run += 1;
  const outDir = path.join(root, `dist-${run}`);
  write(`src/game-${run}.js`, game(body));
  const camera = await cameraFeature();
  const plugin = gwenFeaturesPlugin(
    () => ({}),
    undefined,
    () => [camera, HANDLE],
  );
  await build({
    root,
    configFile: false,
    mode: "production",
    logLevel: "silent",
    plugins: [plugin],
    define: { __GWEN_DEV__: "false" },
    resolve: {
      alias: ENGINE_ENTRY_ROWS.map(({ id, target }) => ({ find: id, replacement: target })),
    },
    ssr: { noExternal: true },
    build: {
      ssr: path.join(root, `src/game-${run}.js`),
      outDir,
      minify: false,
      rollupOptions: { output: { format: "es", entryFileNames: "out.mjs" } },
    },
  });
  const ran = spawnSync(process.execPath, [path.join(outDir, "out.mjs")], {
    encoding: "utf8",
    timeout: TIMEOUT,
  });
  const line = ran.stdout.trim().split("\n").at(-1);
  const seen: unknown = line ? JSON.parse(line) : ran.stderr;
  return { flag: plugin.api?.flags("ssr").get(FEATURE), seen };
}

describe("gwen:features — a method rule with the real camera-core", { timeout: TIMEOUT }, () => {
  it("a shake moves in a pause", async () => {
    expect(await play(SHAKE)).toEqual({ flag: true, seen: { moved: true } });
  });

  it("no shake, no real clock", async () => {
    expect({ none: await play(""), shaken: await play(SHAKE) }).toEqual({
      none: { flag: false, seen: { moved: false } },
      shaken: { flag: true, seen: { moved: true } },
    });
  });
});
