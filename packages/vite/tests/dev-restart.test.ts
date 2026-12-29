/**
 * A dev restart that Vite refuses: the old server goes on, on the whole old config (#2139).
 * A real dev server, the public `gwen()` and a real `gwen.config.ts`. A test reads what the server
 * answers, and asks no file before the refusal: the server would keep its answer.
 */

import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gwen } from "../src/index.js";
import type { GwenTransformPipelineApi } from "../src/pipeline/transform-pipeline.js";
import {
  answers,
  answersOf,
  ASKS_EARLY,
  config,
  css,
  FEATURE,
  game,
  LATE,
  open,
  ran,
  refused,
  release,
  roots,
  textOf,
  throwing,
  TIMEOUT,
  TRANSFORMS_EARLY,
  typed,
  WAIT,
  write,
  writeConfig,
} from "./dev-restart-helpers.js";

afterEach(release);

/** `register()` on the pipeline: the message of its refusal, or "accepted". */
function lateRegister(plugins: ReturnType<typeof gwen>): string {
  const api: GwenTransformPipelineApi | undefined = plugins.find(
    (plugin) => plugin.name === "gwen:transform-pipeline",
  )?.api;
  try {
    api?.register({ name: "gwen:test-late", run: () => [] });
    return "accepted";
  } catch (error) {
    return String(error);
  }
}

/** A refused load, then what the old server does: `register()` before `ssr` is first asked. */
async function afterRefusedLoad(bad: string, cause: string) {
  const { plugins, server } = await refused(bad, cause, { server: LATE });
  // Asked first: an environment that starts closes the window a load would have left open.
  const register = lateRegister(plugins);
  return { register, client: await answers(server), ssr: await ran(server, "ssr") };
}

const KEPT_AFTER_REFUSED_LOAD = {
  client: answersOf("old"),
  ssr: ["ran-old"],
  register: expect.stringContaining("register() was called after buildStart."),
};

/**
 * Saves `file` until the watcher reports it. Before the watch is live the system can lose a save,
 * and Chokidar drops a change of a file that follows the one it reported by less than 50 ms.
 */
async function saved(
  server: ViteDevServer,
  file: string,
  text: (save: number) => string,
): Promise<void> {
  const seen: string[] = [];
  const see = (reported: string): void => {
    seen.push(reported);
  };
  server.watcher.on("add", see).on("change", see);
  let saves = 0;
  await vi.waitFor(
    () => {
      if (!seen.includes(file)) writeFileSync(file, text((saves += 1)));
      expect(seen).toContain(file);
    },
    { ...WAIT, interval: 100 },
  );
  server.watcher.off("add", see).off("change", see);
}

describe("a refused dev restart keeps the old config", { timeout: TIMEOUT }, () => {
  it("wrong folder keeps old", async () => {
    const bad = config("bad", { vite: 'plugins: [{ name: "x" }]' });

    const { server } = await refused(bad, "VITE:PROJECT_ROOT_MISMATCH", { listRoot: false });

    expect(await answers(server)).toEqual(answersOf("old"));
  });

  it("setup throw keeps old", async () => {
    const bad = config("bad", { setup: 'throw new Error("boom");' });

    expect(await afterRefusedLoad(bad, "boom")).toEqual(KEPT_AFTER_REFUSED_LOAD);
  });

  it("extender throw keeps old", async () => {
    const setup = 'kit.extendViteConfig(() => { throw new Error("late-extender"); });';

    const { server } = await refused(config("bad", { setup }), "late-extender");

    expect(await answers(server)).toEqual(answersOf("old"));
  });

  it("config throw keeps old", async () => {
    const bad = config("bad", { vite: throwing("config") });

    const { server } = await refused(bad, "late-config");

    expect(await answers(server)).toEqual(answersOf("old"));
  });

  it("configResolved throw keeps old", async () => {
    const bad = config("bad", { vite: throwing("configResolved") });

    const { server } = await refused(bad, "late-configResolved");

    expect(await answers(server)).toEqual(answersOf("old"));
  });

  it("configureServer throw keeps old", async () => {
    const bad = config("bad", { vite: throwing("configureServer") });

    const { root, server } = await refused(bad, "late-configureServer");

    expect({ ...(await answers(server)), types: typed(root) }).toEqual({
      ...answersOf("old"),
      types: ["old-auto"],
    });
  });

  it("configureServer throw after an early ask keeps old", async () => {
    // The plugin that asks early makes the refused server run `buildStart` before the other throws.
    const bad = config("bad", {
      vite: `plugins: [{ name: "early", async configureServer(server) { await server.pluginContainer.resolveId("/src/main.ts"); } }, { name: "x", configureServer() { throw new Error("late-server"); } }]`,
    });

    const { root, server } = await refused(bad, "late-server");

    expect({ ...(await answers(server)), types: typed(root) }).toEqual({
      ...answersOf("old"),
      types: ["old-auto"],
    });
  });

  it("refused redirect list stays out", async () => {
    const old = config("old", { setup: 'kit.addAutoImports([{ name: "usePlay", from: "pkg" }]);' });
    // The refused config drops `pkg`.
    const bad = config("bad", { vite: throwing("configResolved") });

    const { server } = await refused(bad, "late-configResolved", { old });
    // A chunk of the dependency optimizer: its cache is outside the game, where `pkg` is not found.
    const chunk = join(server.config.cacheDir, "chunk.js");
    write(server.config.cacheDir, "chunk.js", 'import "pkg";\n');
    const found = await server.pluginContainer.resolveId("pkg", chunk);

    expect(found?.id ?? "").toContain("node_modules/pkg/index.js");
  });

  it("invalid config keeps old", async () => {
    const bad = config("bad", { top: "engine: { maxEntities: 0 }," });

    expect(await afterRefusedLoad(bad, "Invalid gwen.config")).toEqual(KEPT_AFTER_REFUSED_LOAD);
  });

  it("good save after one refusal", async () => {
    const bad = config("bad", { vite: throwing("configResolved") });
    const { root, server } = await refused(bad, "late-configResolved");
    const kept = await answers(server);

    // A plugin of the good config has a file transformed early: that answer is not kept.
    writeConfig(root, config("good", { vite: TRANSFORMS_EARLY }));
    await server.restart();
    // Written by `buildStart`, which reads the folders of the config that runs then.
    const wasm = readFileSync(join(root, ".gwen/types/wasm-modules.d.ts"), "utf8");

    expect({ kept, saved: await answers(server), wasm: wasm.includes('"ai-good"') }).toEqual({
      kept: answersOf("old"),
      saved: answersOf("good"),
      wasm: true,
    });
  });

  it("good save after two refusals", async () => {
    const bad = config("bad", { vite: throwing("configResolved") });
    const { root, server } = await refused(bad, "late-configResolved");
    await server.restart();
    const kept = await answers(server);

    // A plugin of the good config asks a file early: its types and transforms are still the good ones.
    writeConfig(root, config("good", { vite: ASKS_EARLY }));
    await server.restart();
    const wasm = readFileSync(join(root, ".gwen/types/wasm-modules.d.ts"), "utf8");

    expect({
      kept,
      saved: await answers(server),
      types: typed(root),
      wasm: wasm.includes('"ai-good"'),
    }).toEqual({
      kept: answersOf("old"),
      saved: answersOf("good"),
      types: ["good-auto"],
      wasm: true,
    });
  });

  it("refused base and cache folder stay out", async () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "gwen-dev-restart-cache-")));
    roots.push(outside);
    const cached = (name: string, vite = ""): string =>
      config(name, {
        top: "features: { feat: false },",
        module: FEATURE,
        setup: 'kit.addAutoImports([{ name: "usePlay", from: "pkg" }]);',
        vite: `cacheDir: ${JSON.stringify(join(outside, name))}, ${vite}`,
      });
    // A chunk of the dependency optimizer of the old server: package code, outside the game.
    const chunk = join(outside, "old", "chunk.js");
    write(outside, "old/chunk.js", 'import { play } from "pkg";\nplay();\n');
    const bad = cached("bad", `base: "/sub/", ${throwing("configResolved")}`);

    const { server } = await refused(bad, "late-configResolved", { old: cached("old") });
    const first = textOf(await server.pluginContainer.load("\0virtual:gwen/hmr-first"));
    const found = await server.pluginContainer.resolveId("pkg", chunk);
    const transformed = await server.transformRequest(`/@fs${chunk}`).then(
      () => "",
      (error: unknown) => String(error),
    );

    expect({
      base: first.includes('watchFileReads(import.meta.hot, "/")'),
      // Found from the game: the chunk folder holds no `node_modules`.
      redirected: found?.id.includes("node_modules/pkg") ?? false,
      // The rules of the module are not read in a chunk of the running optimizer.
      transformed,
    }).toEqual({ base: true, redirected: true, transformed: "" });
  });

  it("watched save refused then repaired", async () => {
    const root = game();
    const { server, logs } = await open(root, gwen(), { watch: {} });
    await saved(server, join(root, "probe.txt"), (save) => "x".repeat(save));

    writeConfig(root, config("bad", { vite: 'plugins: [{ name: "x" }]' }));
    await vi.waitFor(() => expect(logs).toContain("server restart failed"), WAIT);
    expect(logs.join("\n")).toContain("VITE:PROJECT_ROOT_MISMATCH");
    expect(await css(server)).toEqual(["old.css"]);

    // The repair follows the refusal at once: the watcher may not report its first save.
    await saved(server, join(root, "gwen.config.ts"), () => config("good"));
    await vi.waitFor(async () => expect(await css(server)).toEqual(["good.css"]), WAIT);
  });
});
