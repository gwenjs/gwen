/**
 * gwen:features reach — a real production build of a game that calls an installed package with a
 * preload, run in node on the real WASM: its scene waits for the preload the run holds.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { build } from "../isolated-server.js";

const require = createRequire(import.meta.url);
/** The folder of a package this one depends on, or of this one. */
const folderOf = (name: string): string =>
  name === "vite"
    ? fileURLToPath(new URL("../..", import.meta.url))
    : dirname(require.resolve(`@gwenjs/${name}/package.json`));
const TIMEOUT = 120_000;

let root = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-reach-run-")));
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  for (const name of ["app", "core", "kit", "vite"]) {
    symlinkSync(folderOf(name), join(root, "node_modules", "@gwenjs", name), "dir");
  }
  // `@gwenjs/core/node` looks for the wasm next to its own folder: `<dist>/../wasm`.
  symlinkSync(join(folderOf("core"), "wasm"), join(root, "wasm"), "dir");
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function write(file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** Stands for the browser entry: it goes to the scene while it holds the preload. */
const RUN = `import { startScenes } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import { probe, release } from "./probe";
import { Main } from "./scenes/main";
import { Menu } from "./scenes/menu";
const engine = await createEngine({ maxEntities: 16 });
const seen = {};
try {
  await engine.startExternal();
  const scenes = (registry) => {
    registry.register(Menu);
    registry.register(Main);
  };
  await startScenes(engine, scenes, "menu");
  const going = engine.tryInject("scenes").replace("main", { params: {} });
  await new Promise((done) => setTimeout(done, 100));
  seen.before = probe.entered;
  release();
  await going;
  seen.after = probe.entered;
} catch (thrown) {
  seen.error = thrown.code ?? String(thrown);
} finally {
  await engine.stop();
}
console.log(JSON.stringify(seen));
`;

/** Builds a game whose scene calls `name` of the package, then runs it in node. */
async function play(name: "box" | "preload"): Promise<unknown> {
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  write(
    "gwen.config.ts",
    `import { defineConfig } from "@gwenjs/app";\nexport default defineConfig({ mainScene: "main" });\n`,
  );
  write("node_modules/held-kit/package.json", `{ "name": "held-kit", "type": "module" }`);
  write(
    "node_modules/held-kit/index.js",
    `import { onPreload } from "@gwenjs/core/scene";\nexport function box(held) { return held; }\nexport function preload(held) { onPreload(() => held); }\n`,
  );
  write(
    "src/probe.ts",
    `export const probe = { entered: false };\nexport let release: () => void;\nexport const held = new Promise<void>((done) => (release = done));\n`,
  );
  write(
    "src/scenes/main.ts",
    `import { defineScene } from "@gwenjs/core/scene";\nimport { ${name} } from "held-kit";\nimport { held, probe } from "../probe";\nexport const Main = defineScene("main", (self) => {\n  ${name}(held);\n  self.onEnter(() => {\n    probe.entered = true;\n  });\n});\n`,
  );
  write(
    "src/scenes/menu.ts",
    `import { defineScene } from "@gwenjs/core/scene";\nexport const Menu = defineScene("menu", () => {});\n`,
  );
  write("src/main.ts", RUN);
  const plugins = gwen();
  await build({
    root,
    configFile: false,
    mode: "production",
    logLevel: "silent",
    plugins,
    ssr: { noExternal: true },
    build: {
      ssr: join(root, "src/main.ts"),
      outDir: join(root, `dist-${name}`),
      minify: false,
      rollupOptions: { output: { format: "es", entryFileNames: "out.mjs" } },
    },
  });
  const api: unknown = plugins.find((plugin) => plugin.name === "gwen:features")?.api;
  if (typeof api !== "object" || api === null || !("flags" in api)) throw new Error("no api");
  if (typeof api.flags !== "function") throw new Error("no flags");
  const flags: ReadonlyMap<string, boolean> = api.flags("ssr");
  const run = spawnSync(process.execPath, [join(root, `dist-${name}`, "out.mjs")], {
    encoding: "utf8",
    timeout: TIMEOUT,
  });
  const seen: unknown = JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "null");
  return { preload: flags.get("scenePreload"), seen };
}

it(
  "a called preload holds its scene",
  async () => {
    expect({ box: await play("box"), preload: await play("preload") }).toEqual({
      // With nothing called, the flag is off and the scene is entered at once.
      box: { preload: false, seen: { before: true, after: true } },
      preload: { preload: true, seen: { before: false, after: true } },
    });
  },
  TIMEOUT,
);
