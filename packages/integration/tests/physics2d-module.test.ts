import { describe, expect, it } from "vitest";
import type { GwenKit } from "@gwenjs/schema";
import { resolveConfigOf } from "./resolve-config";

function isKit(value: object): value is GwenKit {
  return "options" in value;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};
}

function recordingKit(calls: string[]): GwenKit {
  const target = { options: {} };
  const proxy = new Proxy(target, {
    get(target, key) {
      if (typeof key !== "string") return undefined;
      if (key === "options") return target.options;
      return (..._args: readonly unknown[]) => {
        calls.push(key);
      };
    },
  });
  if (!isKit(proxy)) {
    throw new Error("recording kit is missing options");
  }
  return proxy;
}

describe("@gwenjs/physics2d module", () => {
  it("the module setup registers the plugin, auto-imports and vite plugin only", async () => {
    const calls: string[] = [];
    const loaded = await import("@gwenjs/physics2d/module");
    await loaded.default.setup({}, recordingKit(calls));
    expect(calls).toEqual(["addPlugin", "addAutoImports", "addVitePlugin", "addSourceTransform"]);
  });

  it("validate reports a bad layer bit as physics2d.layers.player", async () => {
    const { GwenApp, GwenAppConfigError } = await import("@gwenjs/app/resolve");
    const loaded = await import("@gwenjs/physics2d/module");
    const resolved = {
      ...(await resolveConfigOf({})),
      modules: [loaded.default({ layers: { player: 99 } })],
    };
    const app = new GwenApp();
    let issues: ReadonlyArray<{ path: string; expected: string; received: string }> = [];
    let caughtConfig = false;
    try {
      await app.setupModules(resolved);
    } catch (error) {
      if (!(error instanceof GwenAppConfigError)) throw error;
      caughtConfig = true;
      issues = error.issues;
    }
    expect(caughtConfig).toBe(true);
    const issue = issues.find((item) => item.path === "modules.0.layers.player");
    expect(issue?.path).toBe("modules.0.layers.player");
    expect(issue?.expected).toBe("an integer in [0, 31]");
    expect(issue?.received).toBe("99");
  });

  it("null layers pass setupModules", async () => {
    const { GwenApp } = await import("@gwenjs/app/resolve");
    const loaded = await import("@gwenjs/physics2d/module");
    let failure = "";
    let declared = 0;
    try {
      const resolved = {
        ...(await resolveConfigOf({})),
        modules: [loaded.default({ layers: JSON.parse("null") })],
      };
      const app = new GwenApp();
      await app.setupModules(resolved);
      declared = app.pluginDeclarations.filter(
        (item) => item.src === "@gwenjs/physics2d" && item.export === "Physics2DPlugin",
      ).length;
    } catch (error) {
      failure = error instanceof Error ? `${error.name}: ${error.message}` : "unknown";
    }
    expect({ failure, declared }).toEqual({ failure: "", declared: 1 });
  });

  it("setup declares Physics2DPlugin with JSON-serializable options", async () => {
    const { GwenApp } = await import("@gwenjs/app/resolve");
    const loaded = await import("@gwenjs/physics2d/module");
    const resolved = {
      ...(await resolveConfigOf({})),
      modules: [loaded.default({ gravity: { y: -9.81 } })],
    };
    const app = new GwenApp();
    const declaration = await app.setupModules(resolved).then(
      () => app.pluginDeclarations.find((item) => item.src === "@gwenjs/physics2d"),
      () => undefined,
    );
    expect(declaration).toMatchObject({
      src: "@gwenjs/physics2d",
      export: "Physics2DPlugin",
      options: { gravity: { y: -9.81 } },
    });
    expect(JSON.parse(JSON.stringify(declaration))).toEqual(declaration);
  });

  it("the declared export exists on the package entry", async () => {
    const entry = await import("@gwenjs/physics2d");
    const { GwenApp } = await import("@gwenjs/app/resolve");
    const loaded = await import("@gwenjs/physics2d/module");
    const resolved = { ...(await resolveConfigOf({})), modules: [loaded.default] };
    const app = new GwenApp();
    const declaration = await app.setupModules(resolved).then(
      () => app.pluginDeclarations.find((item) => item.src === "@gwenjs/physics2d"),
      () => undefined,
    );
    expect(declaration?.export).toBe("Physics2DPlugin");
    expect(typeof entry.Physics2DPlugin).toBe("function");
  });

  it("the module defaults carry no gravity key, so pixelsPerMeter decides the gravity", async () => {
    const loaded = await import("@gwenjs/physics2d/module");
    const defaults: Readonly<Record<string, unknown>> = { ...loaded.default.defaults };
    expect(defaults.pixelsPerMeter).toBe(50);
    expect("gravity" in defaults).toBe(false);
  });

  it("a declared physics2d option set holds pixelsPerMeter and no static gravity", async () => {
    const { GwenApp } = await import("@gwenjs/app/resolve");
    const loaded = await import("@gwenjs/physics2d/module");
    const resolved = {
      ...(await resolveConfigOf({})),
      modules: [loaded.default({ pixelsPerMeter: 100 })],
    };
    const app = new GwenApp();
    await app.setupModules(resolved);
    const declaration = app.pluginDeclarations.find((item) => item.src === "@gwenjs/physics2d");
    const options: Readonly<Record<string, unknown>> = asRecord(declaration?.options);
    expect(options.pixelsPerMeter).toBe(100);
    expect("gravity" in options).toBe(false);
  });

  it("validate reports a bad pixelsPerMeter as physics2d.pixelsPerMeter", async () => {
    const { GwenApp, GwenAppConfigError } = await import("@gwenjs/app/resolve");
    const loaded = await import("@gwenjs/physics2d/module");
    const resolved = {
      ...(await resolveConfigOf({})),
      modules: [loaded.default({ pixelsPerMeter: 0 })],
    };
    let issues: ReadonlyArray<{ path: string; expected: string; received: string }> = [];
    try {
      await new GwenApp().setupModules(resolved);
    } catch (error) {
      if (!(error instanceof GwenAppConfigError)) throw error;
      issues = error.issues;
    }
    const issue = issues.find((item) => item.path === "modules.0.pixelsPerMeter");
    expect(issue?.expected).toBe("a finite number greater than 0");
    expect(issue?.received).toBe("0");
  });

  it.runIf(__GWEN_DEV__)(
    "validate reports a non-boolean suspectWarnings as physics2d.suspectWarnings",
    async () => {
      const { GwenApp, GwenAppConfigError } = await import("@gwenjs/app/resolve");
      const loaded = await import("@gwenjs/physics2d/module");
      const resolved = {
        ...(await resolveConfigOf({})),
        modules: [loaded.default(JSON.parse('{"suspectWarnings":"no"}'))],
      };
      let issues: ReadonlyArray<{ path: string; expected: string; received: string }> = [];
      try {
        await new GwenApp().setupModules(resolved);
      } catch (error) {
        if (!(error instanceof GwenAppConfigError)) throw error;
        issues = error.issues;
      }
      const issue = issues.find((item) => item.path === "modules.0.suspectWarnings");
      expect(issue?.expected).toBe("a boolean");
      expect(issue?.received).toBe('"no"');
    },
  );
});
