/**
 * @file A module given as a value in `modules`: `fixture({ level: 1 })` or the bare `fixture`.
 * Each test checks that the module is callable before it calls it.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defineGwenModule, type GwenModule } from "@gwenjs/kit/module";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { resolveGwenConfig, resolveLoadedConfig } from "../src/config.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { loadModule } from "../src/module-import.js";

// A type alias: an interface has no index signature, so it does not assign to `GwenModule`.
type FixtureOptions = {
  level: number;
  mode: string;
};

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

function makeFixture(seen: unknown[], extra: Partial<GwenModule<FixtureOptions>> = {}) {
  return defineGwenModule<FixtureOptions>({
    meta: { name: "@test/fixture" },
    defaults: { level: 0, mode: "a" },
    setup(options) {
      seen.push(options);
    },
    ...extra,
  });
}

async function settle(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
    return undefined;
  } catch (error) {
    return error;
  }
}

function issuesOf(error: unknown): readonly GwenConfigIssue[] {
  expect(error).toBeInstanceOf(GwenAppConfigError);
  if (!(error instanceof GwenAppConfigError)) throw new Error("expected GwenAppConfigError");
  expect(error.code).toBe("APP:CONFIG_INVALID");
  return error.issues;
}

async function loadFixture(name: string): Promise<GwenModule> {
  throw new Error(`[test] no loader for ${name}`);
}

describe("a module given as a value", () => {
  it("a value entry passes call options over defaults", async () => {
    const seen: unknown[] = [];
    const fixture = makeFixture(seen);
    expect(typeof fixture).toBe("function");
    const config = resolveLoadedConfig({
      modules: [fixture({ level: 1 })],
      localModulesDir: false,
    });
    await new GwenApp().setupModules(config, loadFixture);
    expect(seen).toEqual([{ level: 1, mode: "a" }]);
  });

  it("validate issue on a value entry fails at modules.0", async () => {
    const fixture = makeFixture([], {
      validate: (options) =>
        options.level > 0
          ? []
          : [{ path: "level", expected: "a level above 0", received: "0", owner: "@test/fixture" }],
    });
    expect(typeof fixture).toBe("function");
    const config = resolveLoadedConfig({
      modules: [fixture({ level: 0 })],
      localModulesDir: false,
    });
    const error = await settle(() => new GwenApp().setupModules(config, loadFixture));
    const issue = issuesOf(error).find((item) => item.path.startsWith("modules.0"));
    expect(issue?.path).toBe("modules.0.level");
    expect(issue?.expected).toBe("a level above 0");
  });

  it("the same module twice fails at modules.1", async () => {
    const fixture = makeFixture([]);
    expect(typeof fixture).toBe("function");
    const twice = resolveLoadedConfig({
      modules: [fixture({ level: 1 }), fixture({ level: 2 })],
      localModulesDir: false,
    });
    const first = await settle(() => new GwenApp().setupModules(twice, loadFixture));
    expect(issuesOf(first).map((item) => item.path)).toEqual(["modules.1"]);

    const mixed = resolveLoadedConfig({
      modules: [fixture({ level: 1 }), "@test/fixture"],
      localModulesDir: false,
    });
    const second = await settle(() => new GwenApp().setupModules(mixed, async () => fixture));
    expect(issuesOf(second).map((item) => item.path)).toEqual(["modules.1"]);
  });

  it("a value entry with a configKey section fails", async () => {
    const fixture = makeFixture([], { meta: { name: "@test/fixture", configKey: "fixture" } });
    expect(typeof fixture).toBe("function");
    const user = {
      modules: [fixture({ level: 1 })],
      fixture: { level: 2 },
      localModulesDir: false as const,
    };
    const error = await settle(() =>
      new GwenApp().setupModules(resolveLoadedConfig(user), loadFixture),
    );
    const issue = issuesOf(error).find((item) => item.path === "fixture");
    expect(issue?.expected).toBe("no top-level section for a module given as a value");
    expect(issue?.owner).toBe("@test/fixture");
  });

  it("a callable module loads by its string name from src/modules", async () => {
    const seen: unknown[] = [];
    const fixture = makeFixture(seen);
    expect(typeof fixture).toBe("function");
    const loaded = await loadModule(
      "fixture",
      async () => ({ default: fixture }),
      "src/modules/fixture.ts",
    );
    expect(loaded.meta.name).toBe("@test/fixture");
    await new GwenApp().setupModules(
      resolveLoadedConfig({ modules: ["@test/fixture"], localModulesDir: false }),
      async () => loaded,
    );
    expect(seen).toEqual([{ level: 0, mode: "a" }]);
  });

  it("a non-JSON call option fails at modules.0.level", async () => {
    const fixture = defineGwenModule<{ level: unknown }>({
      meta: { name: "@test/fixture" },
      setup() {},
    });
    expect(typeof fixture).toBe("function");
    const config = resolveLoadedConfig({
      modules: [fixture({ level: () => 1 })],
      localModulesDir: false,
    });
    const error = await settle(() => new GwenApp().setupModules(config, loadFixture));
    const issue = issuesOf(error).find((item) => item.path === "modules.0.level");
    expect(issue?.expected).toBe("a JSON-serializable value");
    expect(issue?.received).toBe("[function]");
  });

  it("the bare module is an entry and a non-module value is rejected", async () => {
    const seen: unknown[] = [];
    const fixture = makeFixture(seen);
    expect(typeof fixture).toBe("function");
    await new GwenApp().setupModules(
      resolveLoadedConfig({ modules: [fixture], localModulesDir: false }),
      loadFixture,
    );
    expect(seen).toEqual([{ level: 0, mode: "a" }]);

    for (const [body, path] of [
      ["modules: ['@test/a', {}]", "modules.1"],
      ["modules: [() => 1]", "modules.0"],
    ] as const) {
      const dir = mkdtempSync(join(tmpdir(), "gwen-module-factory-"));
      dirs.push(dir);
      writeFileSync(join(dir, "gwen.config.ts"), `export default { ${body} };\n`);
      const error = await settle(() => resolveGwenConfig(dir));
      const issue = issuesOf(error).find((item) => item.path === path);
      expect(issue?.expected).toBe("a module name string");
    }
  });
});
