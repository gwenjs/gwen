/**
 * What the close tests of tests/isolated-server.ts share with their child run
 * (tests/fixtures/optimizer-error): a small app with dependencies to pre-bundle, and an optimizer
 * plugin that holds the build until the test lets it go.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import type { Rolldown, ViteDevServer } from "vite";
import { inject } from "vitest";
import { createServer } from "./isolated-server.js";

/** Writes an app whose `dep` package has `count` entries: the optimizer writes one file for each. */
function makeApp(count: number): { root: string; include: string[] } {
  const root = mkdtempSync(join(inject("viteCacheRoot"), "app-"));
  const dep = join(root, "node_modules", "dep");
  mkdirSync(dep, { recursive: true });
  const names = Array.from({ length: count }, (_, index) => String(index));
  const exports = Object.fromEntries(names.map((name) => [`./${name}`, `./${name}.js`]));
  writeFileSync(
    join(dep, "package.json"),
    JSON.stringify({ name: "dep", version: "1.0.0", type: "module", exports }),
  );
  for (const name of names) writeFileSync(join(dep, `${name}.js`), `export const v = ${name};\n`);
  writeFileSync(join(root, "index.html"), "");
  return { root, include: names.map((name) => `dep/${name}`) };
}

/** A server on such an app, with dependency discovery on and `plugin` in the optimizer. */
export function openApp(
  count: number,
  plugin: Rolldown.Plugin,
  holdUntilCrawlEnd = false,
): Promise<ViteDevServer> {
  const { root, include } = makeApp(count);
  return createServer({
    configFile: false,
    root,
    logLevel: "silent",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { holdUntilCrawlEnd, include, rolldownOptions: { plugins: [plugin] } },
  });
}

/**
 * An optimizer plugin that holds `generateBundle` while it is armed. `ended` tells whether
 * `closeBundle` of a held build has run. `onRelease` runs in the hook once it is let go.
 */
export function heldBuild(onRelease: () => void = () => {}) {
  let armed = true;
  let holding = false;
  let ended = false;
  let arrive = (): void => {};
  let letGo = (): void => {};
  const reached = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  const held = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  const plugin: Rolldown.Plugin = {
    name: "test:held-build",
    async generateBundle() {
      if (!armed) return;
      holding = true;
      arrive();
      await held;
      onRelease();
    },
    closeBundle() {
      if (holding) ended = true;
    },
  };
  return {
    plugin,
    reached,
    release: (): void => letGo(),
    ended: (): boolean => ended,
    arm: (on: boolean): void => {
      armed = on;
    },
  };
}

/**
 * Lets the held build go some time after `closing` was started, so never because it resolved, and
 * tells whether the build had ended when it did resolve.
 */
export async function endedWhenClosed(
  build: ReturnType<typeof heldBuild>,
  closing: Promise<void>,
): Promise<boolean> {
  const ended = closing.then(() => build.ended());
  await setTimeout(200);
  build.release();
  return ended;
}
