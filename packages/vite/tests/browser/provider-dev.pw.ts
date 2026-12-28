/**
 * One copy of each package the build brought into the game, in the dev server (#2036). The fixture
 * packages stand for the real camera and renderer packages, which live in other repositories.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  createCache,
  createGame,
  pageErrors,
  prebundled,
  requestedPaths,
  serveBuild,
  serveDev,
  type Game,
  type GameOptions,
  type GamePackage,
  type Served,
} from "./provider-dev-support";

declare global {
  var __providerDevCameraX: number | null | undefined;
  var __providerDevFrames: number | undefined;
  var __providerDevGameHost: unknown;
  var __providerDevPackageHost: unknown;
  var __providerDevState: string | undefined;
}

const CAMERA: GamePackage = { fixture: "camera" };
const RENDERER: GamePackage = { fixture: "renderer" };
/** A game that lists the camera provider beside its camera package. */
const CAMERA_GAME: GameOptions = { packages: [CAMERA], links: ["renderer-core", "camera-core"] };

const games: Game[] = [];
const servers: Served[] = [];

test.afterEach(async () => {
  for (const server of servers.splice(0)) await server.close();
  for (const game of games.splice(0)) game.remove();
});

function game(options: GameOptions): Game {
  const made = createGame(options);
  games.push(made);
  return made;
}

async function dev(root: string): Promise<Served> {
  const served = await serveDev(root);
  servers.push(served);
  return served;
}

/** The camera x the entry reads, once the engine has drawn some frames. */
async function cameraX(page: Page): Promise<number | null | undefined> {
  await expect
    .poll(() => page.evaluate(() => globalThis.__providerDevFrames ?? 0))
    .toBeGreaterThan(10);
  return page.evaluate(() => globalThis.__providerDevCameraX);
}

const cameraCoreFiles = (paths: ReadonlySet<string>): string[] =>
  [...paths].filter((path) => path.includes("camera-core"));

/**
 * Waits for the first run of the optimizer to end, as when a browser opens a server already up.
 * A package the optimizer finds after it makes a second run.
 */
async function firstRun(root: string): Promise<void> {
  const metadata = join(root, "node_modules", ".vite", "deps", "_metadata.json");
  await expect.poll(() => existsSync(metadata)).toBe(true);
}

const rawRendererCore = (paths: ReadonlySet<string>): string[] =>
  [...paths].filter((path) => path.includes("/renderer-core/dist/"));

/** True when the game and the package hold the same `RenderHostPlugin`. */
async function sameRenderHost(page: Page): Promise<boolean> {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          globalThis.__providerDevGameHost !== undefined &&
          globalThis.__providerDevPackageHost !== undefined,
      ),
    )
    .toBe(true);
  return page.evaluate(
    () => globalThis.__providerDevGameHost === globalThis.__providerDevPackageHost,
  );
}

/** The page at `url` reads the camera of the package, from one camera-core file. */
async function expectOneCameraCore(page: Page, url: string): Promise<void> {
  const paths = requestedPaths(page);
  await page.goto(url);
  expect(await cameraX(page)).toBe(100);
  expect(cameraCoreFiles(paths)).toHaveLength(1);
}

test("a package and the entry share one copy of camera-core", async ({ page }) => {
  const { root } = game(CAMERA_GAME);
  await expectOneCameraCore(page, (await dev(root)).url);
});

test("a package and the entry share one copy of renderer-core", async ({ page }) => {
  const { root } = game({ packages: [RENDERER], links: ["renderer-core"] });
  const served = await dev(root);
  const paths = requestedPaths(page);
  await page.goto(served.url);

  expect(await sameRenderHost(page)).toBe(true);
  expect(rawRendererCore(paths)).toEqual([]);
});

test("a package a module declares is one copy, installed and linked", async ({ page }) => {
  for (const linked of [false, true]) {
    const { root } = game({
      packages: [{ fixture: "state", linked }, { fixture: "writer" }],
      links: ["renderer-core"],
    });
    const served = await dev(root);
    await page.goto(served.url);
    await expect
      .poll(() => page.evaluate(() => globalThis.__providerDevState), {
        message: linked ? "linked" : "installed",
      })
      .toBe("writer");
  }
});

test("a linked package is one copy with a cache outside the game", async ({ page }) => {
  const { root } = game({
    packages: [{ fixture: "state", linked: true }, { fixture: "writer" }],
    links: ["renderer-core"],
  });
  const cache = createCache();
  games.push(cache);
  const served = await serveDev(root, cache.root);
  servers.push(served);
  await page.goto(served.url);

  await expect.poll(() => page.evaluate(() => globalThis.__providerDevState)).toBe("writer");
});

test("a cold start with installed packages loads once, with no error", async ({ page }) => {
  const { root } = game({
    packages: [{ fixture: "state" }, { fixture: "writer" }],
    links: ["renderer-core"],
  });
  const served = await dev(root);
  await firstRun(root);
  // A package the first run misses starts a second one. Whether the page then fails depends on when
  // that run ends, so the list of the first run is read too.
  expect
    .soft(prebundled(root).filter((id) => id.startsWith("fixture-provider-dev-")))
    .toEqual(["fixture-provider-dev-state", "fixture-provider-dev-writer"]);
  const errors = pageErrors(page);
  let loads = 0;
  page.on("load", () => {
    loads += 1;
  });
  await page.goto(served.url);

  await expect.poll(() => page.evaluate(() => globalThis.__providerDevState)).toBe("writer");
  expect(errors).toEqual([]);
  expect(loads).toBe(1);
});

test("a camera at x = 100 moves the actor as in the built game", async ({ page }) => {
  const { root } = game(CAMERA_GAME);
  const drawnAt = async (url: string): Promise<number | undefined> => {
    await page.goto(url);
    await cameraX(page);
    return (await page.locator("[data-origin]").boundingBox())?.x;
  };
  const centre = (page.viewportSize()?.width ?? 0) / 2;

  const built = await serveBuild(root);
  servers.push(built);
  const inBuild = await drawnAt(built.url);
  expect(inBuild).toBe(centre - 100);

  expect(await drawnAt((await dev(root)).url)).toBe(inBuild);
});

test("one copy on a cold start and on a warm start", async ({ page, context }) => {
  const { root } = game(CAMERA_GAME);
  const metadata = join(root, "node_modules", ".vite", "deps", "_metadata.json");
  expect(existsSync(metadata)).toBe(false);
  const cold = await dev(root);
  await expectOneCameraCore(page, cold.url);
  await page.close();
  await cold.close();

  expect(existsSync(metadata)).toBe(true);
  const warm = await dev(root);
  await expectOneCameraCore(await context.newPage(), warm.url);
});

test("one copy when the game does not list the provider", async ({ page }) => {
  const { root } = game({
    packages: [{ fixture: "camera", nested: ["camera-core"] }],
    links: ["renderer-core"],
  });
  expect(existsSync(join(root, "node_modules", "@gwenjs", "camera-core"))).toBe(false);
  await expectOneCameraCore(page, (await dev(root)).url);
});

test("a game with no camera loads no camera-core", async ({ page }) => {
  const { root } = game({ packages: [RENDERER], links: ["renderer-core"] });
  const served = await dev(root);
  await firstRun(root);
  const paths = requestedPaths(page);
  const errors = pageErrors(page);
  await page.goto(served.url);

  expect(await sameRenderHost(page)).toBe(true);
  expect(rawRendererCore(paths)).toEqual([]);
  expect(cameraCoreFiles(paths)).toEqual([]);
  const ids = prebundled(root);
  expect(ids.filter((id) => id.includes("camera-core"))).toEqual([]);
  expect(ids.filter((id) => id.startsWith("@gwenjs/app > @gwenjs/core"))).toEqual([]);
  expect(served.terminal.filter((line) => /failed to resolve|error/i.test(line))).toEqual([]);
  expect(errors).toEqual([]);
});
