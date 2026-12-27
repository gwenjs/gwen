/** A scene as default export, or in an export list, runs in a built game and on the dev server. */
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

const IMPORT = 'import { defineScene, onEnter, useScenes } from "@gwenjs/core/scene";\n';

/** A `defineScene` call whose `onEnter` records `name` in the page, then pushes `next`. */
function scene(name: string, next?: string): string {
  const push = next === undefined ? "" : `setTimeout(() => void scenes.push("${next}"), 0);`;
  const scenes = next === undefined ? "" : "const scenes = useScenes();";
  return `defineScene("${name}", () => {
  ${scenes}
  onEnter(() => {
    (globalThis.__entered ??= []).push("${name}");
    ${push}
  });
})`;
}

const entered = (page: Page) => page.evaluate(() => globalThis.__entered ?? []);

async function play(
  page: Page,
  files: Record<string, string>,
  built: boolean,
  expected: readonly string[],
): Promise<void> {
  const failure = await openApp({ fixture: "scene-default-app", files, built }).then(
    (opened) => {
      app = opened;
      return undefined;
    },
    (error: unknown) => String(error),
  );
  expect(failure).toBeUndefined();
  await page.goto(app?.url ?? "");
  await expect.poll(() => entered(page)).toEqual(expected);
  await app?.close();
  app = undefined;
}

async function builtAndDev(
  page: Page,
  files: Record<string, string>,
  expected: readonly string[],
): Promise<void> {
  await play(page, files, true, expected);
  await play(page, files, false, expected);
}

/** One scene file, `src/scenes/level.ts`, that exports `level` in the form `body` writes. */
const level = (body: string): Record<string, string> => ({
  "src/scenes/level.ts": `${IMPORT}${body}\n`,
});

test("built and dev: default defineScene call", async ({ page }) => {
  await builtAndDev(page, level(`export default ${scene("level")};`), ["level"]);
});

test("built and dev: const to export default", async ({ page }) => {
  const body = `const Level = ${scene("level")};\nexport default Level;`;
  await builtAndDev(page, level(body), ["level"]);
});

test("built and dev: const as default in a list", async ({ page }) => {
  const body = `const Level = ${scene("level")};\nexport { Level as default };`;
  await builtAndDev(page, level(body), ["level"]);
});

test("built and dev: const in an export list", async ({ page }) => {
  const body = `const Level = ${scene("level")};\nexport { Level };`;
  await builtAndDev(page, level(body), ["level"]);
});

test("built and dev: level-1.ts and level_1.ts", async ({ page }) => {
  // A build whose scenes module does not parse only fails once the feature scan gives up, at 30 s.
  test.setTimeout(90_000);
  const files = {
    "src/scenes/level-1.ts": `${IMPORT}export default ${scene("level-1", "level_1")};\n`,
    "src/scenes/level_1.ts": `${IMPORT}export default ${scene("level_1")};\n`,
  };
  await builtAndDev(page, files, ["level-1", "level_1"]);
});

test("built and dev: two files with the same export name", async ({ page }) => {
  // A build whose scenes module does not parse only fails once the feature scan gives up, at 30 s.
  test.setTimeout(90_000);
  const files = {
    "src/scenes/menu.ts": `${IMPORT}export const Scene = ${scene("menu", "play")};\n`,
    "src/scenes/play.ts": `${IMPORT}export const Scene = ${scene("play")};\n`,
  };
  await builtAndDev(page, files, ["menu", "play"]);
});
