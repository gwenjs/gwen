/**
 * @file The example of the guide on brought modules, run with the real modules of physics 2D and
 * camera-core. The files are read from the page. Needs `pnpm build:ts`.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { afterEach, describe, expect, it } from "vitest";

const PKG = fileURLToPath(new URL("../", import.meta.url));
const GUIDE = path.join(PKG, "../../docs/kit/custom-module.md");
const CONFIG = `
import { defineConfig } from "@gwenjs/app";
import { tuned } from "./game";
export default defineConfig({ modules: [tuned] });
`;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** The code of the fence that follows `**<file>**` in the guide. */
function fence(file: string): string {
  const page = readFileSync(GUIDE, "utf8");
  const code = page.split(`**${file}**\n\`\`\`ts check\n`)[1]?.split("\n```")[0];
  if (code === undefined) throw new Error(`the guide lost ${file}`);
  return code;
}

/** What the example installs with `game` as its `game.ts`. The refusal of the build otherwise. */
async function installed(game: string) {
  const root = mkdtempSync(path.join(PKG, ".kit-guide-game-"));
  roots.push(root);
  const files = {
    "package.json": JSON.stringify({ name: "kit-guide-game", type: "module" }),
    "gwen.config.ts": CONFIG,
    "platformer.ts": fence("platformer.ts"),
    "game.ts": game,
  };
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(root, file), text);
  const app = new GwenApp();
  try {
    await app.setupModules(await resolveGwenConfig(root), { root });
  } catch (error) {
    return String(error);
  }
  const names = app.modules.map((module) => module.name);
  const physics = app.pluginDeclarations.find((each) => each.src === "@gwenjs/physics2d");
  return { camera: names.includes("@gwenjs/camera-core"), physics: physics?.options };
}

describe("the example of the guide", () => {
  it("the guide example runs", async () => {
    const game = fence("game.ts");
    const [before, after, ...rest] = game.split(", camera: false");
    expect({ written: after !== undefined, twice: rest.length }).toEqual({
      written: true,
      twice: 0,
    });
    const physics = expect.objectContaining({
      gravity: { x: 0, y: 900 },
      pixelsPerMeter: 50,
    });

    expect(await installed(game)).toEqual({ camera: false, physics });
    expect(await installed(`${before}${after}`)).toEqual({ camera: true, physics });
  });
});
