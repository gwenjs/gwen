/**
 * A real production build of a game whose scene registers `self.onEnter`, run in node on the
 * real WASM: a composable works after each `await` of the handler, nested or not.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build } from "./isolated-server.js";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const TIMEOUT = 120_000;

let root = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-self-")));
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "vite"]) {
    symlinkSync(join(packages, name), join(root, "node_modules", "@gwenjs", name), "dir");
  }
  // `@gwenjs/core/node` looks for the wasm next to its own folder: `<dist>/../wasm`.
  symlinkSync(join(packages, "core", "wasm"), join(root, "wasm"), "dir");
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

const SCENE = `import { defineScene } from "@gwenjs/core/scene";
import { defineStore, useStore } from "@gwenjs/core/store";
import { probe } from "../probe";

const Run = defineStore("run", () => ({ lives: 0 }), { scope: "scene" });
const load = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

export const Main = defineScene("main", (self) => {
  self.onEnter(async ({ params }) => {
    await load();
    useStore(Run).lives = 3;
    probe.lives.push(useStore(Run).lives);
    await load();
    probe.lives.push(useStore(Run).lives);
    await load();
    probe.lives.push(useStore(Run).lives);
  });
});
`;

/** Stands for the browser entry: the player goes to the scene from a first one, with params. */
const RUN = `import { startScenes } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import { probe } from "./probe";
import { Main } from "./scenes/main";
import { Menu } from "./scenes/menu";
const engine = await createEngine({ maxEntities: 16 });
let error = null;
try {
  await engine.startExternal();
  const scenes = (registry) => {
    registry.register(Menu);
    registry.register(Main);
  };
  await startScenes(engine, scenes, "menu");
  await engine.tryInject("scenes").replace("main", { params: {} });
} catch (thrown) {
  error = thrown.code ?? String(thrown);
} finally {
  await engine.stop();
}
console.log(JSON.stringify({ lives: probe.lives, error }));
`;

/** Builds the game of `scene` for production and runs it in node. A failed build is its answer. */
async function play(scene: string): Promise<unknown> {
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  write(
    "gwen.config.ts",
    `import { defineConfig } from "@gwenjs/app";\nexport default defineConfig({ mainScene: "main" });\n`,
  );
  write("src/scenes/main.ts", scene);
  write(
    "src/scenes/menu.ts",
    `import { defineScene } from "@gwenjs/core/scene";\nexport const Menu = defineScene("menu", () => {});\n`,
  );
  write("src/probe.ts", `export const probe: { lives: number[] } = { lives: [] };\n`);
  write("src/main.ts", RUN);
  try {
    await build({
      root,
      configFile: false,
      mode: "production",
      logLevel: "silent",
      plugins: gwen(),
      ssr: { noExternal: true },
      build: {
        ssr: join(root, "src/main.ts"),
        outDir: join(root, "dist"),
        minify: false,
        rollupOptions: { output: { format: "es", entryFileNames: "out.mjs" } },
      },
    });
  } catch (error) {
    return { build: String(error) };
  }
  const run = spawnSync(process.execPath, [join(root, "dist", "out.mjs")], {
    encoding: "utf8",
    timeout: TIMEOUT,
  });
  return JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "null");
}

it(
  "built game",
  async () => {
    expect(await play(SCENE)).toEqual({ lives: [3, 3, 3], error: null });
  },
  TIMEOUT,
);

/** `await f(await g())` in a typed handler, then a composable. */
const NESTED = `import { defineScene } from "@gwenjs/core/scene";
import { defineStore, useStore } from "@gwenjs/core/store";
import { probe } from "../probe";

const Run = defineStore("run", () => ({ lives: 0 }), { scope: "scene" });
const load = (lives: number): Promise<number> => new Promise((done) => setTimeout(done, 0, lives));

export const Main = defineScene("main", (self) => {
  self.onEnter(async () => {
    const lives = await load(await load(3));
    useStore(Run).lives = lives;
    probe.lives.push(useStore(Run).lives);
  });
});
`;

it(
  "built nested await",
  async () => {
    expect(await play(NESTED)).toEqual({ lives: [3], error: null });
  },
  TIMEOUT,
);
