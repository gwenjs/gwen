/**
 * The example of the page on `definers` (#2068) runs: its blocks are written in a temp game, the
 * kit linked as a kit author has it, then a real `vite build` with `gwen()` and the built game run
 * by `node` on the real core. The blocks are read from the page, so that the two cannot part.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { built, lines, openGame, removeGames, write } from "./definer-helpers.js";

const TIMEOUT = 120_000;
const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
const EN = fileURLToPath(new URL("../../../docs/kit/define-functions.md", import.meta.url));
const FR = fileURLToPath(new URL("../../../docs/fr/kit/define-functions.md", import.meta.url));
/** A block with the path of its file on the line before it. */
const BLOCK = /^\*\*(\S+\.ts)\*\*\n```ts check\n([\s\S]*?)\n```$/gm;
/** The kit of the page, and the folder of the temp game that holds it. */
const KIT = "@my-scope/kit";
const FOLDER = "kits/kit";

/** What the built game prints: the entry of the main scene, then `push` of the second one. */
const PLAY = lines(
  'import { useActor } from "@gwenjs/core/actor";',
  'import { startScenes } from "@gwenjs/core/bootstrap";',
  'import { createEngine } from "@gwenjs/core/node";',
  'import { useScenes } from "@gwenjs/core/scene";',
  'import { mainScene, registerScenes } from "/@gwenjs/gwen-scenes";',
  'import { Slime } from "./actors";',
  "const engine = await createEngine({ maxEntities: 32 });",
  "try {",
  "  await startScenes(engine, registerScenes, mainScene);",
  "  await engine.advance(1 / 60);",
  "  const scenes = engine.run(() => useScenes());",
  "  const slimes = engine.run(() => useActor(Slime)).count();",
  "  const entered = { current: scenes.current, slimes, name: Slime.__actorName__ };",
  '  await scenes.push("Camp");',
  "  console.log(JSON.stringify({ ...entered, sleeping: scenes.sleeping }));",
  "} finally {",
  "  await engine.stop();",
  "}",
);

/** Compiles only when the scenes of the game are `Cave` and `Camp`. */
const CHECK = lines(
  'import type { GwenSceneRegistry } from "@gwenjs/schema";',
  'export const cave: keyof GwenSceneRegistry = "Cave";',
  "export const all: Record<keyof GwenSceneRegistry, true> = { Cave: true, Camp: true };",
);

afterEach(removeGames);

/** The files of the example of `page`, those of the kit in its own folder. A missing page has none. */
function exampleOf(page: string): Record<string, string> {
  const text = existsSync(page) ? readFileSync(page, "utf8") : "";
  const files: Record<string, string> = {};
  for (const [, path = "", code = ""] of text.matchAll(BLOCK)) {
    files[path.replace(`node_modules/${KIT}/`, `${FOLDER}/`)] = `${code}\n`;
  }
  return files;
}

/** The example of `page` as a game, built for `node`. */
async function buildExample(page: string) {
  const root = openGame({ ...exampleOf(page), "src/play.ts": PLAY, "check.ts": CHECK });
  const exports = { ".": "./index.ts", "./module": "./module.ts" };
  write(root, `${FOLDER}/package.json`, JSON.stringify({ name: KIT, type: "module", exports }));
  // Linked, as its author has it: the build checks its definers.
  mkdirSync(join(root, "node_modules/@my-scope"), { recursive: true });
  symlinkSync(join(root, FOLDER), join(root, "node_modules", KIT), "dir");
  const { message } = await built({
    root,
    plugins: [gwen({ root })],
    ssr: { noExternal: [KIT] },
    build: {
      ssr: "src/play.ts",
      outDir: "dist",
      minify: false,
      rolldownOptions: { external: [/^@gwenjs\//] },
    },
  });
  return { root, message };
}

/** What the built `dist/play.js` prints, read as JSON, or what it dies of. */
function run(root: string): unknown {
  try {
    const out = execFileSync(process.execPath, ["dist/play.js"], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
    return JSON.parse(out.trim().split("\n").at(-1) ?? "");
  } catch (error) {
    return String(error);
  }
}

/** What `tsc` says of `check.ts` with the types of the scenes of the game: "" when it passes. */
function typecheck(root: string): string {
  const args = ["--noEmit", "--strict", "--skipLibCheck", "--target", "es2022"];
  const modules = ["--module", "esnext", "--moduleResolution", "bundler"];
  const files = [".gwen/types/scenes.d.ts", "check.ts"];
  try {
    execFileSync(process.execPath, [tsc, ...args, ...modules, ...files], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
    return "";
  } catch (error) {
    return typeof error === "object" && error !== null && "stdout" in error
      ? String(error.stdout)
      : String(error);
  }
}

describe("the example of the page on definers", { timeout: TIMEOUT }, () => {
  it("the scene of the page is played and typed", async () => {
    for (const page of [EN, FR]) {
      const { root, message } = await buildExample(page);

      expect(message, page).toBe("");
      expect(run(root), page).toMatchObject({ current: "Cave", slimes: 1 });
      expect(typecheck(root), page).toBe("");
    }
  });

  it("the actor is named and the query hoisted", async () => {
    const { root, message } = await buildExample(EN);

    expect(message).toBe("");
    expect(run(root)).toMatchObject({ name: "Slime" });
    const emitted = readFileSync(join(root, "dist/play.js"), "utf8");
    // At the top level of the module: the query is no longer written inside the factory.
    expect(emitted).toMatch(/^(?:const|var) _gwen_q0 = \[/m);
    expect(emitted).toContain("useFoes(_gwen_q0)");
  });

  it("an option of the page acts in the game", async () => {
    const { root, message } = await buildExample(EN);

    expect(message).toBe("");
    // `keepAlive` at the call: `Cave` sleeps under the scene pushed over it.
    expect(run(root)).toMatchObject({ sleeping: ["Cave"] });
  });
});
