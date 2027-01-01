/**
 * @file The page of a game with an installed kit that is not compiled and defines 300 systems with
 * no name: its console says it once. The public `gwen()`, a real server, a real browser.
 */
import { expect, test } from "@playwright/test";
import { createGame, serveDev, type Game, type Served } from "./provider-dev-support";

declare global {
  var __notCompiledScene: number | undefined;
}

const NAMELESS = "defineSystem() called without a name";

function systems(prefix: string): string {
  const names = Array.from({ length: 100 }, (_, index) => `${prefix}${index}`);
  return [
    `import { defineSystem } from "@gwenjs/core/system";`,
    ...names.map((name) => `var ${name} = defineSystem(() => {});`),
    `export const ${prefix} = [${names.join(", ")}];`,
    "",
  ].join("\n");
}

const KIT = "node_modules/raw-kit";
const FILES = {
  [`${KIT}/package.json`]: JSON.stringify({
    name: "raw-kit",
    version: "1.0.0",
    type: "module",
    exports: "./index.js",
    peerDependencies: { "@gwenjs/core": "*" },
  }),
  [`${KIT}/index.js`]: `export * from "./a.js";\nexport * from "./b.js";\nexport * from "./c.js";\n`,
  [`${KIT}/a.js`]: systems("A"),
  [`${KIT}/b.js`]: systems("B"),
  [`${KIT}/c.js`]: systems("C"),
  "src/scenes/main.ts": `import { defineScene } from "@gwenjs/core/scene";
import { A, B, C } from "raw-kit";

export const main = defineScene("main", () => {
  globalThis.__notCompiledScene = A.length + B.length + C.length;
});
`,
};

let game: Game | undefined;
let served: Served | undefined;

test.afterEach(async () => {
  await served?.close();
  game?.remove();
  served = game = undefined;
});

test("the page console says a nameless system once", async ({ page }) => {
  game = createGame({ packages: [], files: FILES });
  served = await serveDev(game.root);
  const lines: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes(NAMELESS)) lines.push(message.text());
  });

  await page.goto(served.url);

  await expect.poll(() => page.evaluate(() => globalThis.__notCompiledScene)).toBe(300);
  expect(lines).toHaveLength(1);
});
