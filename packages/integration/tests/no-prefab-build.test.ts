/**
 * An actor with no prefab in a real production `vite build` of a game with the public `gwen()`: the
 * built game runs, and the marker `gwen:actor` is in the bundle only with such an actor.
 * Needs `pnpm build:ts`.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadGwenModule } from "@gwenjs/core/node";
import { gwen } from "@gwenjs/vite";
import { build } from "vite";
import { afterEach, describe, expect, it } from "vitest";

const PKG = fileURLToPath(new URL("../", import.meta.url));
const MARKER = "gwen:actor";
/** The factory, written in the call as a game writes it: the build reads it there. */
const FACTORY = "() => { onUpdate(() => { ticks += 1; }); }";

/** A game with one actor, defined by `call`. `run` spawns it and plays one frame. */
const game = (call: string): string => `
import { setupGwen } from "@gwenjs/core";
import { defineActor, definePrefab } from "@gwenjs/core/actor";
import { onUpdate } from "@gwenjs/core/system";
import * as glue from "@gwenjs/core/wasm/light/factory";

let ticks = 0;
export const Unit = ${call};

export async function run(wasmModule) {
  const engine = await setupGwen({ glue, wasmModule, wasmInstance: "isolated", maxEntities: 16 });
  try {
    await engine.startExternal();
    await engine.use(Unit.plugin);
    const id = Unit._plugin.spawn();
    await engine.advance(1 / 60);
    return { alive: engine.isAlive(id), ticks };
  } finally {
    await engine.stop();
  }
}
`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Builds `game(call)` for production, then runs the bundle. A refused call gives its code. */
async function play(call: string): Promise<{ marker: boolean; played: unknown }> {
  const root = mkdtempSync(path.join(PKG, ".no-prefab-game-"));
  roots.push(root);
  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  write("package.json", JSON.stringify({ name: "no-prefab-game", type: "module" }));
  write("gwen.config.ts", "export default {};\n");
  write("src/main.ts", game(call));
  const out = path.join(root, "dist", "out.js");
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    plugins: gwen(),
    build: {
      outDir: "dist",
      minify: true,
      lib: { entry: path.join(root, "src/main.ts"), formats: ["es"], fileName: () => "out.js" },
    },
  });
  const marker = readFileSync(out, "utf8").includes(MARKER);
  try {
    const built: unknown = await import(pathToFileURL(out).href);
    if (typeof built !== "object" || built === null || !("run" in built)) {
      return { marker, played: "the bundle has no run" };
    }
    if (typeof built.run !== "function") return { marker, played: "run is no function" };
    const played: unknown = await built.run(await loadGwenModule("light"));
    return { marker, played };
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error;
    return { marker, played: code ? error.code : String(error) };
  }
}

describe("an actor with no prefab, built for production", () => {
  it("built game", async () => {
    const alone = await play(`defineActor(${FACTORY})`);
    const withPrefab = await play(`defineActor(definePrefab([]), ${FACTORY})`);

    const ran = { alive: true, ticks: 1 };
    expect({ alone, withPrefab }).toEqual({
      alone: { marker: true, played: ran },
      withPrefab: { marker: false, played: ran },
    });
  }, 120_000);
});
