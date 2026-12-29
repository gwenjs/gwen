/**
 * @file A kit against the same modules written by hand: the values of the real physics2d it brings,
 * and the weight of a real production `vite build` of a small platform level with the public
 * `gwen()`. Needs `pnpm build:ts`.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { gwen } from "@gwenjs/vite";
import { build } from "vite";
import { afterEach, describe, expect, it } from "vitest";

const PKG = fileURLToPath(new URL("../", import.meta.url));
const fixture = (file: string): string =>
  JSON.stringify(fileURLToPath(new URL(`./fixtures/kit-weight/${file}`, import.meta.url)));

/** `gwen.config.ts` of the game with the kit: it lists the kit, and `extra` modules. */
const withKit = (...extra: string[]): string => `
import { defineConfig } from "@gwenjs/app";
import physics2d from "@gwenjs/physics2d/module";
import platformer from ${fixture("kit/module.ts")};
export default defineConfig({ modules: [${["platformer()", ...extra].join(", ")}] });
`;

/** The same modules and values, written by hand. */
const BY_HAND = `
import { defineConfig } from "@gwenjs/app";
import physics2d from "@gwenjs/physics2d/module";
import sparkle from ${fixture("sparkle/module.ts")};
export default defineConfig({
  modules: [physics2d({ gravity: { x: 0, y: 900 }, pixelsPerMeter: 40 }), sparkle()],
});
`;

const LEVEL = `
import { useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { Block, Coin, Hero } from ${fixture("kit/actors.ts")};

export const Level = defineScene("kit-weight-level", () => {
  const hero = useActor(Hero);
  const block = useActor(Block);
  const coin = useActor(Coin);
  onEnter(() => {
    block.spawn();
    hero.spawn();
    coin.spawn();
  });
});
`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A game folder with `config` as its `gwen.config.ts`. */
function game(config: string): string {
  const root = mkdtempSync(path.join(PKG, ".kit-weight-game-"));
  roots.push(root);
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write("package.json", JSON.stringify({ name: "kit-weight-game", type: "module" }));
  write("gwen.config.ts", config);
  write("src/scenes/Level.ts", LEVEL);
  write(
    ".gwen/index.html",
    `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
  );
  return root;
}

/** The modules of a game, set up: the order of their `setup` and the values physics2d got. */
async function installed(config: string) {
  const root = game(config);
  const app = new GwenApp();
  const order: string[] = [];
  app.buildHooks.hook("module:before", (mod) => {
    if (mod.meta.name.startsWith("kit-weight") || mod.meta.name === "@gwenjs/physics2d") {
      order.push(mod.meta.name);
    }
  });
  await app.setupModules(await resolveGwenConfig(root), { root });
  const declared = app.pluginDeclarations.find((each) => each.src === "@gwenjs/physics2d");
  return { order, physics: declared?.options };
}

/** The feature flags the last build of the `gwen:features` plugin decided. */
function flagsOf(plugins: ReturnType<typeof gwen>): unknown {
  const api: unknown = plugins.find((plugin) => plugin.name === "gwen:features")?.api;
  if (typeof api !== "object" || api === null || !("flags" in api)) return undefined;
  if (typeof api.flags !== "function") return undefined;
  const flags: unknown = api.flags();
  return flags instanceof Map ? Object.fromEntries(flags) : undefined;
}

/** A production build of the game: the gzip size of its scripts and the flags it decided. */
async function weigh(config: string) {
  const root = game(config);
  const plugins = gwen({ root });
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    plugins,
    build: {
      outDir: "dist",
      minify: true,
      rollupOptions: { input: { index: path.join(root, ".gwen/index.html") } },
    },
  });
  const files = readdirSync(path.join(root, "dist"), { recursive: true, encoding: "utf8" });
  const scripts = files.filter((file) => file.endsWith(".js"));
  const texts = scripts.map((file) => readFileSync(path.join(root, "dist", file), "utf8"));
  return {
    gzip: texts.reduce((total, text) => total + gzipSync(text).length, 0),
    level: texts.some((text) => text.includes("kit-weight-level")),
    wasm: files.filter((file) => file.endsWith(".wasm")).length,
    flags: flagsOf(plugins),
  };
}

describe("a kit that brings physics2d", { timeout: 240_000 }, () => {
  it("game gravity over kit", async () => {
    const mine = "physics2d({ gravity: { x: 0, y: 300 } })";
    const kitFirst = await installed(withKit(mine));
    const kitLast = await installed(
      withKit().replace("modules: [platformer()]", `modules: [${mine}, platformer()]`),
    );
    const alone = await installed(withKit());

    const order = ["@gwenjs/physics2d", "kit-weight-sparkle", "kit-weight-kit"];
    const values = (y: number) => ({
      order,
      physics: expect.objectContaining({ gravity: { x: 0, y }, pixelsPerMeter: 40 }),
    });
    expect({ alone, kitFirst, kitLast }).toEqual({
      alone: values(900),
      kitFirst: values(300),
      kitLast: values(300),
    });
  });

  it("kit weighs as by hand", async () => {
    const kit = await weigh(withKit());
    const hand = await weigh(BY_HAND);

    expect({ kit: kit.flags, level: [kit.level, hand.level], wasm: kit.wasm }).toEqual({
      kit: hand.flags,
      level: [true, true],
      wasm: hand.wasm,
    });
    expect(kit.flags).toEqual(expect.objectContaining({ sparkle: false }));
    const sizes = `kit ${kit.gzip} B gzip, by hand ${hand.gzip} B gzip`;
    expect(Math.abs(kit.gzip - hand.gzip), sizes).toBeLessThanOrEqual(300);
  });
});
