/** A game with a feature set to `false` runs, on the dev server and built (#2261). */
import { expect, test, type Page } from "@playwright/test";
import { ENGINE_FEATURES } from "../../src/features/names.js";
import { frameCount, openApp, waitFrames, type App } from "./support";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** `name` and every feature that turns it on, through the `with` of the table. */
function turnedOff(name: string): readonly string[] {
  const off = new Set([name]);
  // A set also walks what is added while it is walked.
  for (const each of off) {
    const entry = ENGINE_FEATURES.find((one) => one.name === each);
    for (const also of entry?.with ?? []) off.add(also);
  }
  return [...off];
}

/** A system that shows its frames, and what the game reads of each flag. */
function framesFile(flags: readonly string[]): string {
  const read = flags.map((flag) => `${flag}: typeof ${flag} !== "undefined" ? ${flag} : "unset"`);
  return `import { useEngine } from "@gwenjs/core";
import { defineSystem } from "@gwenjs/core/system";

const show = (id, text) => {
  const line = document.createElement("p");
  line.id = id;
  line.textContent = text;
  document.body.append(line);
};

export const Frames = defineSystem("Frames", () => {
  const engine = useEngine();
  window.__hmrProbe = { snapshot: () => ({ frameCount: engine.getStats().frameCount }) };
  show("flags", JSON.stringify({ ${read.join(", ")} }));
});

export { show };
`;
}

const SCENE = `import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { Frames, show } from "../frames";

export default defineScene("main", () => {
  useSystem(Frames());
  onEnter(() => show("entered", "main"));
});
`;

/**
 * A game that uses none of the `off` features: one scene, or with `scenes` off no scene at all and
 * its system listed in `plugins`.
 */
function game(off: readonly string[], flags: readonly string[]): Record<string, string> {
  const features = JSON.stringify(Object.fromEntries(off.map((name) => [name, false])));
  const scenes = !off.includes("scenes");
  const entry = scenes
    ? `mainScene: "main"`
    : `plugins: [{ src: "/src/frames.ts", export: "Frames" }]`;
  return {
    "gwen.config.ts": `export default { ${entry}, features: ${features} };\n`,
    "src/frames.ts": framesFile(flags),
    ...(scenes ? { "src/scenes/main.ts": SCENE } : {}),
  };
}

/** Runs the game with `off` set to `false`: it shows, frames advance and nothing fails. */
async function expectRuns(page: Page, off: readonly string[], built: boolean): Promise<void> {
  const flags = ENGINE_FEATURES.filter((entry) => off.includes(entry.name)).map((e) => e.flag);
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`HTTP ${response.status()} ${response.url()}`);
  });
  app = await openApp({ fixture: "scene-default-app", files: game(off, flags), built });
  await page.goto(app.url);
  await expect.poll(async () => failures.length > 0 || (await frameCount(page)) > 3).toBe(true);
  expect(failures).toEqual([]);
  await expect(page.locator("#flags")).toHaveText(
    JSON.stringify(Object.fromEntries(flags.map((flag) => [flag, false]))),
  );
  if (!off.includes("scenes")) await expect(page.locator("#entered")).toHaveText("main");
  await waitFrames(page, await frameCount(page));
  await expect(page.locator("vite-error-overlay")).toHaveCount(0);
  expect(failures).toEqual([]);
  await app.close();
  app = undefined;
}

test("sceneNavigation off, one-scene game runs built and in gwen dev", async ({ page }) => {
  await expectRuns(page, turnedOff("sceneNavigation"), true);
  await expectRuns(page, turnedOff("sceneNavigation"), false);
});

for (const { name } of ENGINE_FEATURES.filter((entry) => entry.name !== "sceneNavigation")) {
  test(`feature off, dev game runs: ${name}`, async ({ page }) => {
    await expectRuns(page, turnedOff(name), false);
  });
}
