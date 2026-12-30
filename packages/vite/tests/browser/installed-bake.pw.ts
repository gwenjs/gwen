/**
 * A game with `@gwenjs/physics3d` installed from its tarball: a ball falls on a `.glb` terrain and
 * rests at the height of the mesh, in the built game and in dev.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, test, type Page } from "@playwright/test";
import {
  CHILD,
  childEnv,
  GROUND_Y,
  installGame,
  packPhysics3D,
  RADIUS,
  repoDir,
  START,
} from "../physics3d-installed-app";
import type { Request } from "./installed-bake-child";

declare global {
  var __ball: { x: number; y: number; z: number; vy: number } | undefined;
}

let base = "";
let server: ChildProcess | undefined;

test.setTimeout(150_000);
test.beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "gwen-installed-bake-")));
});
test.afterEach(async () => {
  const child = server;
  server = undefined;
  // A child that never spawned or already exited emits no other `exit`.
  if (child?.pid !== undefined && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  }
  rmSync(base, { recursive: true, force: true });
});

/** Installs the game outside of the repository and serves it from a plain `node`. */
function serve(serve: "built" | "dev"): Promise<string> {
  const root = join(base, "game");
  installGame(root, packPhysics3D(join(base, "pack")));
  // The other packages are links into the repository.
  const request: Request = { root, serve, allow: [repoDir] };
  const file = join(base, "request.json");
  writeFileSync(file, JSON.stringify(request));
  const child = spawn(process.execPath, [CHILD, file], {
    cwd: root,
    env: childEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  });
  server = child;
  const errors: string[] = [];
  child.stderr.on("data", (chunk: Buffer) => errors.push(chunk.toString()));
  return new Promise((done, fail) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line.startsWith("http://")) done(line);
    });
    child.on("exit", (code) => fail(new Error(`the server exited ${code}: ${errors.join("")}`)));
  });
}

const frames = (page: Page, count: number) =>
  page.evaluate(
    (wanted) =>
      new Promise<void>((done) => {
        let seen = 0;
        const tick = (): void => {
          seen += 1;
          if (seen > wanted) done();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    count,
  );

async function expectBallAtRest(page: Page, url: string): Promise<void> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(url);
  const height = GROUND_Y + RADIUS;
  await expect
    .poll(
      async () => {
        const ball = await page.evaluate(() => globalThis.__ball);
        const resting =
          ball !== undefined && Math.abs(ball.y - height) < 0.05 && Math.abs(ball.vy) < 0.05;
        return resting ? "at rest on the terrain" : JSON.stringify({ ball, errors });
      },
      { timeout: 60_000 },
    )
    .toBe("at rest on the terrain");
  // A ball that falls through also passes this height: it must still be there later.
  await frames(page, 60);
  const ball = await page.evaluate(() => globalThis.__ball);
  expect(ball?.y).toBeCloseTo(height, 1);
  expect(ball?.x).toBeCloseTo(START.x, 1);
  expect(ball?.z).toBeCloseTo(START.z, 1);
}

test("built game rests an actor on glb terrain", async ({ page }) => {
  await expectBallAtRest(page, await serve("built"));
});

test("dev game rests an actor on glb terrain", async ({ page }) => {
  await expectBallAtRest(page, await serve("dev"));
});
