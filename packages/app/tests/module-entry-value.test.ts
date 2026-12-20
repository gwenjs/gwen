/**
 * @file A module given as a value in `modules`: `fixture({ level: 1 })` or the bare `fixture`.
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
import type { GwenModuleEntry } from "../src/types.js";

type FixtureOptions = { level: number; mode: string };

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

function makeFixture(events: unknown[], extra: Partial<GwenModule<FixtureOptions>> = {}) {
  return defineGwenModule<FixtureOptions>({
    meta: { name: "@test/fixture" },
    defaults: { level: 0, mode: "a" },
    validate(options) {
      events.push({ validate: { ...options } });
      return [];
    },
    setup(options) {
      events.push({ setup: { ...options } });
    },
    ...extra,
  });
}

type Fixture = ReturnType<typeof makeFixture>;

function loaderOf(registry: Record<string, GwenModule>): (name: string) => Promise<GwenModule> {
  return async (name) => {
    const mod = registry[name];
    if (mod === undefined) throw new Error(`[test] unknown module ${name}`);
    return mod;
  };
}

/** Runs `setupModules` and returns the app and the error, which is `undefined` when none. */
async function boot(
  modules: GwenModuleEntry[],
  registry: Record<string, GwenModule> = {},
  extra: object = {},
): Promise<{ app: GwenApp; error: unknown }> {
  const app = new GwenApp();
  try {
    const config = resolveLoadedConfig({ modules, localModulesDir: false, ...extra });
    await app.setupModules(config, loaderOf(registry));
    return { app, error: undefined };
  } catch (error) {
    return { app, error };
  }
}

function issuesOf(error: unknown): readonly GwenConfigIssue[] {
  expect(error).toBeInstanceOf(GwenAppConfigError);
  if (!(error instanceof GwenAppConfigError)) throw new Error("expected GwenAppConfigError");
  expect(error.code).toBe("APP:CONFIG_INVALID");
  return error.issues;
}

function setupsOf(events: readonly unknown[]): unknown[] {
  return events.flatMap((event) =>
    typeof event === "object" && event !== null && "setup" in event ? [event.setup] : [],
  );
}

function pluginNames(app: GwenApp, wanted: readonly string[]): string[] {
  return app.pluginDeclarations.flatMap((entry) =>
    entry.name !== undefined && wanted.includes(entry.name) ? [entry.name] : [],
  );
}

describe("a module given as a value", () => {
  it("a call passes its options over defaults and through validate", async () => {
    const events: unknown[] = [];
    const fixture = makeFixture(events);
    const { error } = await boot([fixture({ level: 1 })]);
    expect(error).toBeUndefined();
    expect(events).toEqual([
      { validate: { level: 1, mode: "a" } },
      { setup: { level: 1, mode: "a" } },
    ]);
  });

  it("a bare entry and an empty call give the defaults", async () => {
    const entries: ((module: Fixture) => GwenModuleEntry)[] = [(f) => f, (f) => f()];
    for (const entry of entries) {
      const events: unknown[] = [];
      const fixture = makeFixture(events);
      const { error } = await boot([entry(fixture)]);
      expect(error).toBeUndefined();
      expect(events).toEqual([
        { validate: { level: 0, mode: "a" } },
        { setup: { level: 0, mode: "a" } },
      ]);
    }
  });

  it("two values of one module fail at modules.1", async () => {
    const events: unknown[] = [];
    const fixture = makeFixture(events);
    const { error } = await boot([fixture({ level: 1 }), fixture({ level: 2 })]);
    const issue = issuesOf(error).find((item) => item.path === "modules.1");
    expect(issue?.owner).toBe("@gwenjs/app");
    expect(issue?.expected).toBe("a module listed once");
    expect(issue?.received).toBe('"@test/fixture" already at modules.0');
    expect(setupsOf(events)).toEqual([]);
  });

  it("a value and a string specifier whose meta.name differs fail at modules.1", async () => {
    const fixture = makeFixture([]);
    const registry = { "@test/alias": fixture };
    const first = await boot([fixture({ level: 1 }), "@test/alias"], registry);
    expect(issuesOf(first.error).map((item) => item.path)).toEqual(["modules.1"]);
    expect(issuesOf(first.error).map((item) => item.expected)).toEqual(["a module listed once"]);
    const second = await boot(["@test/alias", fixture()], registry);
    expect(issuesOf(second.error).map((item) => item.path)).toEqual(["modules.1"]);
    expect(issuesOf(second.error).map((item) => item.expected)).toEqual(["a module listed once"]);
  });

  it("a call with a configKey section fails at modules.0", async () => {
    const events: unknown[] = [];
    const fixture = makeFixture(events, { meta: { name: "@test/fixture", configKey: "fixture" } });
    const { error } = await boot([fixture({ level: 1 })], {}, { fixture: { level: 2 } });
    const issue = issuesOf(error).find((item) => item.path === "modules.0");
    expect(issue?.owner).toBe("@test/fixture");
    expect(issue?.expected).toBe('no top-level "fixture" section for a module given as a value');
    expect(setupsOf(events)).toEqual([]);
  });

  it("a bare entry with a configKey section fails at modules.0", async () => {
    const fixture = makeFixture([], { meta: { name: "@test/fixture", configKey: "fixture" } });
    const { error } = await boot([fixture], {}, { fixture: { level: 2 } });
    expect(issuesOf(error).map((item) => item.path)).toEqual(["modules.0"]);
    expect(issuesOf(error).map((item) => item.expected)).toEqual([
      'no top-level "fixture" section for a module given as a value',
    ]);
  });

  it("a value for the tween module replaces the default in its slot", async () => {
    const events: unknown[] = [];
    const tween = defineGwenModule<{ poolSize: number }>({
      meta: { name: "@gwenjs/core:tween", configKey: "tween" },
      defaults: { poolSize: 256 },
      setup(options, kit) {
        events.push({ setup: { ...options } });
        kit.addPlugin({ src: "@test/plugin", export: "Tween", name: "test:tween" });
      },
    });
    const after = defineGwenModule({
      meta: { name: "@test/after" },
      setup(_options, kit) {
        kit.addPlugin({ src: "@test/plugin", export: "After", name: "test:after" });
      },
    });
    const { app, error } = await boot([after, tween({ poolSize: 8 })]);
    expect(error).toBeUndefined();
    expect(events).toEqual([{ setup: { poolSize: 8 } }]);
    expect(pluginNames(app, ["gwen:tween", "test:tween", "test:after"])).toEqual([
      "test:tween",
      "test:after",
    ]);
  });

  it("a value for the renderer-core module replaces the default", async () => {
    const events: unknown[] = [];
    const renderer = defineGwenModule<{ ratio: number }>({
      meta: { name: "@gwenjs/renderer-core" },
      defaults: { ratio: 1 },
      setup(options, kit) {
        events.push({ setup: { ...options } });
        kit.addPlugin({ src: "@test/plugin", export: "Host", name: "test:host" });
      },
    });
    const { app, error } = await boot([renderer({ ratio: 2 })]);
    expect(error).toBeUndefined();
    expect(setupsOf(events)).toEqual([{ ratio: 2 }]);
    expect(pluginNames(app, ["test:host"])).toEqual(["test:host"]);
    expect(app.bootstrapDeclarations.map((entry) => entry.name)).toEqual([]);
  });

  it("a validate issue and a function option fail at modules.0.level and modules.0.tick", async () => {
    const fixture = defineGwenModule<{ level: number; tick?: unknown }>({
      meta: { name: "@test/fixture" },
      defaults: { level: 1 },
      validate: (options) =>
        options.level > 0
          ? []
          : [{ path: "level", expected: "a level above 0", received: "0", owner: "@test/fixture" }],
      setup() {},
    });
    const plain = await boot([fixture({ level: 0, tick: () => 1 })]);
    const found = issuesOf(plain.error);
    const level = found.find((item) => item.path === "modules.0.level");
    const tick = found.find((item) => item.path === "modules.0.tick");
    expect(level?.expected).toBe("a level above 0");
    expect(level?.owner).toBe("@test/fixture");
    expect(tick?.expected).toBe("a JSON-serializable value");
    expect(tick?.owner).toBe("@test/fixture");

    // A module with a configKey reports at the entry too, not under its key.
    const tween = defineGwenModule<{ poolSize: number }>({
      meta: { name: "@gwenjs/core:tween", configKey: "tween" },
      defaults: { poolSize: 256 },
      validate: (options) =>
        options.poolSize > 0
          ? []
          : [
              {
                path: "poolSize",
                expected: "a pool size above 0",
                received: "0",
                owner: "@gwenjs/core:tween",
              },
            ],
      setup() {},
    });
    const keyed = await boot([fixture(), tween({ poolSize: 0 })]);
    const issue = issuesOf(keyed.error).find((item) => item.expected === "a pool size above 0");
    expect(issue?.path).toBe("modules.1.poolSize");
    expect(issue?.owner).toBe("@gwenjs/core:tween");
    expect(issuesOf(keyed.error).map((item) => item.path)).toEqual(["modules.1.poolSize"]);
  });

  it("a tuple, a plain object and an unnamed function fail with the module value text", async () => {
    for (const body of [
      'modules: [["@test/a", { level: 1 }]]',
      "modules: [{ meta: { name: 'x' }, setup() {} }]",
      "modules: [() => 1]",
    ]) {
      const dir = mkdtempSync(join(tmpdir(), "gwen-module-entry-"));
      dirs.push(dir);
      writeFileSync(join(dir, "gwen.config.ts"), `export default { ${body} };\n`);
      const error = await resolveGwenConfig(dir).then(
        () => undefined,
        (caught: unknown) => caught,
      );
      const issue = issuesOf(error).find((item) => item.path === "modules.0");
      expect(issue?.expected).toBe("a module name string or a module value");
      expect(issue?.owner).toBe("@gwenjs/app");
    }
  });
});
