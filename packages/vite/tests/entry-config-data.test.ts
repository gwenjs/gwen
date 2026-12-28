/**
 * Tests @gwenjs/vite
 * Config is data: `plugins` and `logger.providers` are declarations the entry imports,
 * the entry holds one JSON `__gwenConfig` and never imports the config file.
 */

import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import type { ConfigEnv, UserConfig } from "vite";
import { GwenApp, resolveGwenConfig } from "@gwenjs/app/resolve";
import { gwen } from "../src/index.js";
import { generateEntryModule } from "../src/entry-gen.js";
import { entryResolvedFixture } from "./entry-resolved-fixture.js";
import { build } from "./isolated-server.js";

declare global {
  var __fixtureLoaded: boolean | undefined;
}

type ConfigHook = (config: UserConfig, env: ConfigEnv) => Promise<UserConfig | null | void>;
type LoadHook = (id: string) => Promise<string | null | undefined> | string | null | undefined;

const ENTRY_ID = "\0/@gwenjs/gwen-entry";
const project = fileURLToPath(new URL("./fixtures/config-data/", import.meta.url));

function entryOf(resolved: object, declarations: Parameters<typeof generateEntryModule>[1] = []) {
  return generateEntryModule(false, declarations, [], { ...entryResolvedFixture, ...resolved });
}

/** Local name an import line of the entry gives to `src`, one per import line. */
function localNames(code: string, src: string): string[] {
  const pattern = new RegExp(`^import (?:\\{ \\w+ as (\\w+) \\}|(\\w+)) from "${src}";$`, "gm");
  return [...code.matchAll(pattern)].map((match) => match[1] ?? match[2] ?? "");
}

/** The value of the `const __gwenConfig = ...` line of the entry. */
function configOf(code: string): unknown {
  const line = code.split("\n").find((text) => text.startsWith("const __gwenConfig = "));
  if (line === undefined) return undefined;
  return runInThisContext(`(() => { ${line}; return __gwenConfig; })()`);
}

/** The entry the plugin generates for the fixture project, as `vite dev` would load it. */
async function fixtureEntry(): Promise<string> {
  const plugin = gwen()[0];
  if (!plugin) throw new Error("gwen() returned no plugin");
  const config = plugin.config;
  const load = plugin.load;
  if (typeof config !== "function" || typeof load !== "function") {
    throw new Error("the plugin has no config or load hook");
  }
  await (config as ConfigHook)({ root: project }, { command: "serve", mode: "development" });
  const code = await (load as LoadHook)(ENTRY_ID);
  if (typeof code !== "string") throw new Error("the entry module was not generated");
  return code;
}

/** Every JS chunk of one build of the fixture, joined. */
async function chunksOf(mode: "production" | "development"): Promise<string> {
  const result = await build({
    configFile: false,
    root: project,
    mode,
    logLevel: "silent",
    plugins: gwen(),
    build: { write: false, minify: false },
  });
  const parts: string[] = [];
  for (const group of Array.isArray(result) ? result : [result]) {
    if (!("output" in group)) continue;
    for (const item of group.output) if (item.type === "chunk") parts.push(item.code);
  }
  return parts.join("\n");
}

describe("the entry installs config declarations", () => {
  it("declarations imported, not deduped, no Node runtime", async () => {
    const once = entryOf({ plugins: [{ src: "@scope/a", export: "A" }] });
    const [only] = localNames(once, "@scope/a");
    expect(localNames(once, "@scope/a")).toHaveLength(1);
    expect(once).toContain(`await engine.use(${only}());`);

    const twice = entryOf({
      plugins: [
        { src: "@scope/a", export: "A" },
        { src: "@scope/a", export: "A" },
      ],
    });
    const names = localNames(twice, "@scope/a");
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    for (const name of names) expect(twice).toContain(`await engine.use(${name}());`);

    expect(entryOf({ plugins: [] })).toBe(entryOf({}));
    expect(entryOf({ plugins: [] })).not.toContain("@scope/a");

    // Node resolves the config and runs module setup: it never loads a declared source.
    globalThis.__fixtureLoaded = undefined;
    const config = await resolveGwenConfig(project);
    await new GwenApp().setupModules(config, { root: project });
    expect(globalThis.__fixtureLoaded).toBeUndefined();
    expect(localNames(await fixtureEntry(), "/src/plugin-a.ts")).toHaveLength(1);
  });

  it("entry and build hold no gwen.config.ts", async () => {
    expect(entryOf({})).not.toContain("gwen.config");
    expect(await fixtureEntry()).not.toContain("gwen.config");
    expect(await chunksOf("production")).not.toContain("config-file-sentinel");
  }, 120_000);

  it("order screen, A, B, C; devOnly not in production", async () => {
    const code = await fixtureEntry();
    const [a] = localNames(code, "/src/plugin-a.ts");
    const [b] = localNames(code, "/src/plugin-b.ts");
    const positions = [
      code.indexOf("await engine.use(_gwenBoot0("),
      code.indexOf("await engine.use(_gwenBoot1("),
      code.indexOf(`await engine.use(${a}(`),
      code.indexOf(`await engine.use(${b}(`),
      code.indexOf("for (const factory of _localPlugins)"),
    ];
    expect(positions.every((at) => at >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((x, y) => x - y));
    // The development entry loads the devOnly declaration of the config, after A.
    expect(code.indexOf('await import("/src/plugin-dev.ts")')).toBeGreaterThan(positions[2] ?? 0);
    expect(code.indexOf('await import("/src/plugin-dev.ts")')).toBeLessThan(positions[3] ?? 0);

    // The option is in the config, the sentinel in the plugin body: each one proves its own part.
    const development = await chunksOf("development");
    expect(development).toContain("config-dev-only-option");
    expect(development).toContain("config-dev-only-sentinel");
    const production = await chunksOf("production");
    expect(production).not.toContain("config-dev-only-option");
    expect(production).not.toContain("config-dev-only-sentinel");
  }, 120_000);
});

describe("module setup code stays out of the browser bundle", () => {
  it("production chunks hold no module setup code, plugin-b stays", async () => {
    const code = await chunksOf("production");
    // Positive control: the plugin module `setup` registers is bundled, its code is in the chunks.
    expect([code.includes("fixture:b")]).toEqual([true]);
    // `setup` is the only place that names the module and calls `addPlugin`.
    for (const marker of ["config-data-b", "addPlugin"]) {
      expect([marker, code.includes(marker)]).toEqual([marker, false]);
    }
  }, 120_000);
});

describe("the entry installs logger declarations", () => {
  it("a logger provider reaches createEngine as an instance", () => {
    const code = entryOf({
      logger: {
        minLevel: "info",
        providers: [{ src: "@gwenjs/core", export: "consoleLogProvider" }],
      },
    });
    const [provider] = localNames(code, "@gwenjs/core").filter((name) => name !== "createEngine");
    expect(provider).toBeDefined();
    const start = code.indexOf("createEngine(");
    const call = code.slice(start, code.indexOf("\n", start));
    expect(call).toContain(`providers: [${provider}()]`);
    // The JSON config keeps the level and never the provider declarations.
    expect(configOf(code)).toEqual({ logger: { minLevel: "info" } });

    for (const logger of [undefined, {}, { providers: [] }]) {
      const none = entryOf({ logger });
      expect(none).not.toContain("consoleLogProvider");
      expect(none).toContain("createEngine({");
    }
    // `[]` delivers nothing and stays `[]`; an absent key leaves the engine its console default.
    const createEngineCall = (code: string): string => {
      const at = code.indexOf("createEngine(");
      return code.slice(at, code.indexOf("\n", at));
    };
    expect(createEngineCall(entryOf({ logger: { providers: [] } }))).toContain("providers: []");
    expect(createEngineCall(entryOf({ logger: {} }))).not.toContain("providers:");
    expect(createEngineCall(entryOf({}))).not.toContain("providers:");
  });
});

describe("the entry reads options from one JSON config", () => {
  it("optionsFrom reads __gwenConfig, __proto__ own", () => {
    const sections = JSON.parse('{"audio": {"__proto__": {"polluted": true}, "volume": 3}}');
    const code = entryOf(sections, [
      { src: "@gwenjs/audio", optionsFrom: "audio" },
      { src: "@gwenjs/map", optionsFrom: { size: "audio", ["__proto__"]: "audio" } },
    ]);
    expect(code).toContain('_gwenPlugin0(__gwenConfig["audio"] ?? {})');
    expect(code).toContain('_gwenPlugin1({ ["size"]: __gwenConfig["audio"], ["__proto__"]');
    expect(code).not.toMatch(/(?<![\w])gwenConfig\[/);
    expect(code).not.toMatch(/(?<![\w])gwenConfig\./);

    // The config line parses JSON: a `__proto__` data key stays an own property.
    const config = configOf(code);
    const audio =
      typeof config === "object" && config !== null && "audio" in config ? config.audio : undefined;
    if (typeof audio !== "object" || audio === null) throw new Error("the config has no audio");
    expect(Object.getOwnPropertyNames(audio)).toContain("__proto__");
    expect(Object.getPrototypeOf(audio)).toBe(Object.prototype);
    expect("polluted" in audio ? audio.polluted : undefined).toBeUndefined();
    expect("volume" in audio ? audio.volume : undefined).toBe(3);
  });

  it("contracts stay out", () => {
    const code = entryOf({ contracts: { visual: "@scope/html" }, audio: { volume: 3 } });
    expect(configOf(code)).toEqual({ audio: { volume: 3 } });
  });
});
