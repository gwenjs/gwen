// gwen:features — the idle limit belongs to the build. The dev server never waits, so it never arms.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { build, createServer } from "../isolated-server.js";
import type { ScanClock, ScanHandle } from "../../src/features/graph.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

const LIMIT = 1_000;

/** Counts the timers the scan sets. Time never moves: nothing fires. */
function countingClock(): { sets: () => number; clock: ScanClock } {
  let sets = 0;
  const set = (): ScanHandle => {
    sets += 1;
    return {};
  };
  return { sets: () => sets, clock: { now: () => 0, set, clear: () => undefined } };
}

let root = "";
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-features-timeout-dev-")));
  fs.writeFileSync(path.join(root, "package.json"), `{ "name": "game", "type": "module" }`);
  fs.mkdirSync(path.join(root, "engine"));
  fs.writeFileSync(
    path.join(root, "engine/flags.js"),
    `export const SCENES = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;\n`,
  );
  fs.writeFileSync(path.join(root, "main.js"), `export { SCENES } from "./engine/flags.js";\n`);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** A third-party plugin: `main.js` waits for the module that reads a flag. */
const loadsFlags = (): Plugin => ({
  name: "test:load-flags",
  async transform(_code, id) {
    if (id === path.join(root, "main.js"))
      await this.load({ id: path.join(root, "engine/flags.js") });
    return null;
  },
});

describe("gwen:features — the idle limit in dev and in one build", { timeout: 8_000 }, () => {
  it("dev with a plugin calling this.load resolves with no timer, and the same plugin object arms once in a build", async () => {
    const counter = countingClock();
    const plugin = gwenFeaturesPlugin(() => undefined, { limit: LIMIT, clock: counter.clock });
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin, loadsFlags()],
      server: { host: "127.0.0.1", port: 0 },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    try {
      const result = await server.transformRequest("/main.js");
      expect(result?.code).toContain("SCENES");
      expect(counter.sets()).toBe(0);
    } finally {
      await server.close();
    }
    // The same plugin object, in a build whose clock never moves: two modules read a flag, the
    // first one waits and arms one timer.
    const reader = (name: string): string =>
      `export const ${name} = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;\n`;
    fs.writeFileSync(path.join(root, "a.js"), reader("a"));
    fs.writeFileSync(path.join(root, "b.js"), reader("b"));
    fs.writeFileSync(
      path.join(root, "main.js"),
      `export * from "./a.js";\nexport * from "./b.js";\n`,
    );
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [plugin],
      build: {
        outDir: path.join(root, "dist"),
        minify: false,
        lib: { entry: path.join(root, "main.js"), formats: ["es"], fileName: "out" },
      },
    });
    expect(plugin.api?.flags().get("scenes")).toBe(false);
    expect(counter.sets()).toBe(1);
  });
});
