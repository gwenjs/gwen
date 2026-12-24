/**
 * `close()` of the suite's dev server waits until the dependency optimizer has stopped writing.
 * Vite's own `close()` removes `deps_temp_*` while rolldown writes in it: an unhandled ENOENT.
 */

import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { Rolldown } from "vite";
import { describe, expect, it, vi } from "vitest";
import { endedWhenClosed, heldBuild, openApp } from "./isolated-server-close-app.js";

/** A number of milliseconds after `createServer` resolved, or once the build writes its bundle. */
type Moment = number | "generateBundle";

function listing(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).sort();
}

/** Closes a server at `moment` and reports what still happened after `close()` resolved. */
async function closeAt(moment: Moment) {
  let closed = false;
  const lateHooks: string[] = [];
  let arrive = (): void => {};
  const bundling = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const seen = (hook: string): void => {
    if (closed) lateHooks.push(hook);
  };
  const plugin: Rolldown.Plugin = {
    name: "test:late-hooks",
    buildStart: () => seen("buildStart"),
    generateBundle: () => {
      seen("generateBundle");
      setImmediate(arrive);
    },
    closeBundle: () => seen("closeBundle"),
  };
  const server = await openApp(40, plugin);
  if (moment === "generateBundle") await bundling;
  else if (moment > 0) await setTimeout(moment);
  await server.close();
  closed = true;
  const atClose = listing(server.config.cacheDir);
  await setTimeout(25);
  const moved = listing(server.config.cacheDir).join() !== atClose.join();
  return { moment, moved, lateHooks };
}

/** Runs the fixture's own vitest project and gives its exit code and everything it printed. */
function runVitest(dir: string): Promise<{ code: number | null; output: string }> {
  const vitest = dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
  const child = spawn(
    process.execPath,
    [join(vitest, "vitest.mjs"), "run", "--root", dir, "--config", join(dir, "vitest.config.ts")],
    { env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" } },
  );
  let output = "";
  const collect = (chunk: Buffer): void => {
    output += chunk.toString();
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });
}

describe("closing an isolated vite test server", () => {
  it("close resolves only after the held optimizer build ended", async () => {
    const build = heldBuild();
    const server = await openApp(2, build.plugin);
    try {
      await build.reached;
      expect(await endedWhenClosed(build, server.close())).toBe(true);
    } finally {
      build.release();
      await server.close();
    }
  });

  it("a second close waits for the held optimizer build too", async () => {
    const build = heldBuild();
    const server = await openApp(2, build.plugin);
    try {
      await build.reached;
      const first = server.close();
      expect(await endedWhenClosed(build, server.close())).toBe(true);
      await first;
    } finally {
      build.release();
      await server.close();
    }
  });

  it("close still waits for the optimizer after a server restart", async () => {
    const build = heldBuild();
    build.arm(false);
    const server = await openApp(2, build.plugin);
    try {
      // The first build ends and is committed: the restart has no writing build to cancel.
      await vi.waitFor(() => expect(existsSync(join(server.config.cacheDir, "deps"))).toBe(true));
      build.arm(true);
      await server.restart(true);
      await build.reached;
      expect(await endedWhenClosed(build, server.close())).toBe(true);
    } finally {
      build.release();
      await server.close();
    }
  });

  it("close waits for the build that a restart left writing in a removed folder", async () => {
    const build = heldBuild();
    const server = await openApp(2, build.plugin);
    try {
      await build.reached;
      // The restart removes the folder of the held build. Its own build goes through and is
      // committed, so no temp folder is listed while the first build still has to write.
      build.arm(false);
      await server.restart(true);
      await vi.waitFor(() => expect(existsSync(join(server.config.cacheDir, "deps"))).toBe(true));
      let released = false;
      const closedAfterRelease = server.close().then(() => released);
      await setTimeout(200);
      released = true;
      build.release();
      expect(await closedAfterRelease).toBe(true);
    } finally {
      build.release();
      await server.close();
    }
  });

  // A hook that throws ends the chain of `closeBundle` hooks: the helper's own late one never runs.
  // Here the dependency scan fails, the fixture of the last test fails the dependency build.
  it("close resolves when a closeBundle of the caller throws", async () => {
    const server = await openApp(2, {
      name: "test:throwing-close",
      closeBundle: () => {
        throw new Error("closeBundle of the caller");
      },
    });
    await expect(server.close()).resolves.toBeUndefined();
  });

  // The runner's timeout is wide: the run takes a few seconds, more on a loaded machine.
  it("many closes during a real write leave the cache folder untouched and reject nothing", async () => {
    const rejections: unknown[] = [];
    const record = (reason: unknown): void => {
      rejections.push(reason);
    };
    process.on("unhandledRejection", record);
    try {
      const moments: Moment[] = [0, 1, 2, 3, "generateBundle"];
      const disturbed: Awaited<ReturnType<typeof closeAt>>[] = [];
      for (let round = 0; round < 4; round += 1) {
        for (const moment of moments) {
          const result = await closeAt(moment);
          if (result.moved || result.lateHooks.length > 0) disturbed.push(result);
        }
      }
      // Nothing to optimize: the run makes `deps_temp_*` and never builds in it. Under Vite's
      // default `holdUntilCrawlEnd`, with no request, that folder stays until the close.
      for (const holdUntilCrawlEnd of [false, true]) {
        const server = await openApp(0, { name: "test:nothing" }, holdUntilCrawlEnd);
        await server.close();
      }
      // A restart during such a scan: the old server leaves its empty folder behind for good.
      const restarted = await openApp(0, { name: "test:nothing" });
      await restarted.restart(true);
      await restarted.close();
      expect(disturbed).toEqual([]);
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", record);
    }
  }, 30_000);

  // A whole child vitest run: its time limit is not a limit on the wait of `close()`.
  it("a failing optimizer build is waited for and still makes a vitest run red", async () => {
    const fixture = fileURLToPath(new URL("./fixtures/optimizer-error/", import.meta.url));
    const { code, output } = await runVitest(fixture);
    expect(output, output).toMatch(/Tests\s+2 passed/);
    expect(code).not.toBe(0);
    expect(output).toContain("Error during dependency optimization");
    expect(output).toContain("optimizer-error: the plugin failed");
    expect(output).toContain("optimizer-error: closeBundle failed");
  }, 60_000);
});
