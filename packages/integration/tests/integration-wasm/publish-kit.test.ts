/**
 * @file The kit of the page "Publish a kit", installed from a test registry and played by Node on
 * the real WASM, as its package ships: no file of it is transformed. Needs `pnpm build:ts`.
 */
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

import { removeFolders } from "../first-kit-setup.ts";

const KIT = fileURLToPath(new URL("../fixtures/publish-kit/kit/package.json", import.meta.url));
const SETUP = new URL("../publish-kit-setup.ts", import.meta.url).href;

// One install for the whole file.
let game: Promise<{ readonly root: string; readonly requests: readonly string[] }> | undefined;

async function installed() {
  expect(existsSync(KIT), "the kit of the fixture").toBe(true);
  const help: typeof import("../publish-kit-setup.ts") = await import(/* @vite-ignore */ SETUP);
  game ??= help.installedGame(help.builtDrops());
  return { help, ...(await game) };
}

afterAll(removeFolders);

describe("the installed kit", { timeout: 400_000 }, () => {
  it("installed kit finds its actor after await", async () => {
    const { help, root, requests } = await installed();
    // From the registry of the test, in the store of the game: not linked.
    expect(requests).toContain("/drops-1.0.0.tgz");
    expect(realpathSync(path.join(root, "node_modules/@publish-kit/drops"))).toContain(
      path.join(root, "node_modules/.pnpm"),
    );

    // The scene spawns its drop after an `await`.
    const rain = await help.play(root, "rain", __GWEN_DEV__ ? "development" : "production");

    expect(rain.drops).toBe(1);
  });

  it("installed actors have variable names", async () => {
    const { help, root } = await installed();

    // The inspector reads names in a dev run only.
    const sky = await help.play(root, "sky", "development");

    expect(sky.names).toEqual(["Cloud", "Drop"]);
  });
});
