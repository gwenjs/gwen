/**
 * A dev restart that Vite refuses leaves nothing of its features, source transforms and aliases
 * behind (#2139). A real dev server, the public `gwen()` and a real `gwen.config.ts`. A test reads
 * what the server answers, and asks no file before the refusal: the server would keep its answer.
 */

import type { ViteDevServer } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import type { gwen } from "../src/index.js";
import type { GwenTransformPipelineApi } from "../src/pipeline/transform-pipeline.js";
import {
  config,
  FEATURE,
  LATE,
  ran,
  refused,
  release,
  served,
  throwing,
  TIMEOUT,
  typed,
  write,
  writeConfig,
} from "./dev-restart-helpers.js";

afterEach(release);

/**
 * A Vite plugin of the config that registers, in its `configResolved`, the unit `probe:<unit>`:
 * it marks a served file with `ran-<mark>`.
 */
const registers = (unit: string, mark: string): string =>
  `{ name: "reg", configResolved(resolved) { resolved.plugins.find((p) => p.name === "gwen:transform-pipeline").api.register({ name: "probe:${unit}", run: () => [{ kind: "insert", at: 0, text: "/*ran-${mark}*/" }] }); } }`;

/** `register()` on the pipeline of the running server: the refusal, or "accepted". */
function registerLate(plugins: ReturnType<typeof gwen>): string {
  const api: GwenTransformPipelineApi | undefined = plugins.find(
    (plugin) => plugin.name === "gwen:transform-pipeline",
  )?.api;
  try {
    api?.register({
      name: "gwen:test-late",
      run: () => [{ kind: "insert", at: 0, text: "/*ran-late*/" }],
    });
    return "accepted";
  } catch (error) {
    return String(error);
  }
}

/** A good save, then the restart that takes it. */
async function save(server: ViteDevServer, root: string, text: string): Promise<void> {
  writeConfig(root, text);
  await server.restart();
}

describe("a refused dev restart leaves nothing behind", { timeout: TIMEOUT }, () => {
  it("refused feature stays out", async () => {
    const off = { top: "features: { feat: false },", module: FEATURE };
    const bad = config("bad", { ...off, vite: throwing("configResolved") });
    const { root, server } = await refused(bad, "late-configResolved", {
      old: config("old", { module: FEATURE }),
    });
    write(root, "src/uses.ts", 'import { play } from "pkg";\nplay();\n');
    const kept = (await served(server, "src/uses.ts")).error;

    await save(server, root, config("good", off));

    expect({ kept, saved: (await served(server, "src/uses.ts")).error }).toEqual({
      kept: "",
      saved: expect.stringContaining("VITE:FEATURE_OFF"),
    });
  });

  it("good save turns a feature on for a file asked early", async () => {
    const off = config("old", { top: "features: { feat: false },", module: FEATURE });
    const bad = config("bad", { module: FEATURE, vite: throwing("configResolved") });
    const { root, server, logs } = await refused(bad, "late-configResolved", { old: off });
    write(root, "src/uses.ts", 'import { play } from "pkg";\nplay();\n');
    // A plugin of the good config has the file transformed before the new server takes over.
    const asks = `plugins: [{ name: "early", async configureServer(server) { await server.transformRequest("/src/uses.ts"); } }]`;

    await save(server, root, config("good", { module: FEATURE, vite: asks }));

    const refusals = logs.filter((line) => line === "server restart failed").length;
    const { error } = await served(server, "src/uses.ts");
    expect({ refusals, error, ran: await ran(server) }).toEqual({
      refusals: 1,
      error: "",
      ran: ["ran-good"],
    });
  });

  it("refused unit never runs", async () => {
    const vite = `plugins: [${registers("u", "unit")}, { name: "x", configResolved() { throw new Error("late-unit"); } }]`;
    const { root, server } = await refused(config("bad", { vite }), "late-unit");
    const kept = await ran(server);

    await save(server, root, config("good"));

    expect({ kept, saved: await ran(server) }).toEqual({ kept: ["ran-old"], saved: ["ran-good"] });
  });

  it("unit registered after a refusal never runs", async () => {
    const bad = config("bad", { vite: throwing("configResolved") });
    const { root, plugins, server } = await refused(bad, "late-configResolved");
    const register = registerLate(plugins);
    const kept = await ran(server);

    await save(server, root, config("good"));

    expect({ register, kept, saved: await ran(server) }).toEqual({
      register: "accepted",
      kept: ["ran-old"],
      saved: ["ran-good"],
    });
  });

  it("late environment takes nothing refused", async () => {
    const results: unknown[] = [];
    for (const hook of ["configResolved", "configureServer"]) {
      const vite = `plugins: [${registers("u", "unit")}, { name: "x", ${hook}() { throw new Error("late-${hook}"); } }]`;
      const bad = config("bad", { vite });
      const { root, server } = await refused(bad, `late-${hook}`, { server: LATE });
      // `ssr` first: it starts now, after the refusal, before `client` is asked.
      const ssr = await ran(server, "ssr");
      const client = await ran(server);
      const types = typed(root);

      await save(server, root, config("good"));

      const saved = [await ran(server, "ssr"), await ran(server)];
      results.push({ ssr, client, types, saved });
    }

    const kept = {
      ssr: ["ran-old"],
      client: ["ran-old"],
      types: ["old-auto"],
      saved: [["ran-good"], ["ran-good"]],
    };
    expect(results).toEqual([kept, kept]);
  });

  it("good save takes a refused unit name", async () => {
    const vite = `plugins: [${registers("u", "unit")}, { name: "x", configResolved() { throw new Error("late-unit"); } }]`;
    const { root, server, logs } = await refused(config("bad", { vite }), "late-unit");

    // Another unit object under the same name.
    await save(server, root, config("good", { vite: `plugins: [${registers("u", "fresh")}]` }));

    const refusals = logs.filter((line) => line === "server restart failed").length;
    expect({ refusals, saved: (await ran(server)).sort() }).toEqual({
      refusals: 1,
      saved: ["ran-fresh", "ran-good"],
    });
  });

  it("refused alias stays out", async () => {
    const aliased = (name: string, key: string): string =>
      config(name, { vite: `resolve: { alias: { "${key}": "/src/lib" } },` });
    const bad = config("bad", { vite: throwing("configResolved") });
    const { root, server } = await refused(bad, "late-configResolved", {
      old: aliased("old", "@game"),
    });
    const system = (key: string): string =>
      `import { defineSystem } from "${key}/barrel";\nexport const Move = defineSystem(() => {});\n`;
    write(root, "src/lib/barrel.ts", 'export { defineSystem } from "@gwenjs/core/system";\n');
    write(root, "src/kept.ts", system("@game"));
    write(root, "src/saved.ts", system("@next"));
    /** The system got its name: the transform followed the barrel behind the alias. */
    const named = async (file: string): Promise<boolean> =>
      (await served(server, file)).code.includes('defineSystem("Move"');
    const kept = await named("src/kept.ts");

    await save(server, root, aliased("good", "@next"));

    expect({ kept, saved: await named("src/saved.ts") }).toEqual({ kept: true, saved: true });
  });
});
