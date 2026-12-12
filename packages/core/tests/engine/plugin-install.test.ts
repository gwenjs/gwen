/**
 * The install side of the plugin registry, tested through its own seam.
 * Installer-owned logic runs over an in-memory host. Effects the registry owns
 * (a freed key, a dropped scope, an unlisted plugin) are proven through a real engine.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenErrorPayload, IGwenLogger } from "@gwenjs/schema";
import { GwenScope } from "../../src/context/scope";
import { GwenPluginDependencyError, GwenPluginProvideError } from "../../src/engine/engine-errors";
import type { GwenPlugin } from "../../src/engine/engine-types";
import { ScopedHooksTracker } from "../../src/engine/hook-tracker";
import {
  createPluginInstaller,
  type PluginInstallDeps,
  type PluginInstallHost,
} from "../../src/engine/plugin-install";
import { createEngine } from "../../src/node";
import { onCleanup } from "../../src/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    "ins:alpha": { readonly n: number };
    "ins:beta": { readonly n: number };
    "ins:svc": { readonly n: number };
  }
  interface GwenPluginRegistry {
    insBase: { readonly extensionApi: { readonly major: number } };
  }
}

type Engine = Awaited<ReturnType<typeof createEngine>>;
type SetupHost = Parameters<GwenPlugin["setup"]>[0];

const engines: Engine[] = [];

async function open(): Promise<Engine> {
  const engine = await createEngine();
  engines.push(engine);
  return engine;
}

afterEach(async () => {
  const pending = engines.splice(0);
  for (const engine of pending) await engine.stop();
});

function quietLogger(): IGwenLogger {
  const logger: IGwenLogger = {
    debug() {},
    info() {},
    warn() {},
    error() {},
    child() {
      return logger;
    },
  };
  return logger;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One installer over an in-memory host. Only installer-owned logic is proved with it. */
function rig(engine: Engine, events: string[] = []) {
  const names = new Set<string>();
  const plugins: GwenPlugin[] = [];
  const reserved = new Map<string, string>();
  const services = new Set<string>();
  const setupReports: { name: string; error: unknown }[] = [];
  const teardownReports: unknown[] = [];
  const dropped: string[] = [];
  const host: PluginInstallHost = {
    installed: (name) => names.has(name),
    pluginNamed: (name) => plugins.find((plugin) => plugin.name === name),
    hasService: (key) => services.has(key),
    reservedBy: (key) => reserved.get(key),
    ownerOf: () => undefined,
    reserve(name, keys) {
      for (const key of keys) reserved.set(key, name);
    },
    openSetup(plugin, receiver) {
      events.push("open");
      const scope = new GwenScope(receiver, {
        type: "plugin",
        id: plugin.name,
        name: plugin.name,
      });
      return { engine: receiver, scope };
    },
    rollbackState(plugin) {
      events.push("rollback");
      for (const key of plugin.provides ?? []) reserved.delete(key);
    },
    commit(plugin) {
      events.push("commit");
      plugins.push(plugin);
      names.add(plugin.name);
    },
  };
  const deps: PluginInstallDeps = {
    hooks: engine.hooks,
    tracker: new ScopedHooksTracker(),
    assertState() {},
    logger: quietLogger(),
    debug: false,
    reportSetup(plugin, error) {
      setupReports.push({ name: plugin.name, error });
    },
    reportTeardown(_plugin, error) {
      teardownReports.push(error);
    },
    dropIsolation(name) {
      events.push(`drop:${name}`);
      dropped.push(name);
    },
  };
  return {
    installer: createPluginInstaller(host, deps),
    events,
    names,
    setupReports,
    teardownReports,
    dropped,
  };
}

async function thrownBy(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

describe("createPluginInstaller", () => {
  it("use rejects a plugin with a missing plugin and a missing service", async () => {
    const engine = await open();
    const { installer, events } = rig(engine);
    let setups = 0;
    const plugin: GwenPlugin = {
      name: "needy",
      requires: { plugins: ["insBase"], services: ["ins:svc"] },
      setup() {
        setups += 1;
      },
    };

    const error = await thrownBy(installer.use(plugin, engine));

    expect(error).toBeInstanceOf(GwenPluginDependencyError);
    expect(error).toMatchObject({
      code: "CORE:PLUGIN_DEPENDENCY_MISSING",
      plugin: "needy",
      missing: [
        { kind: "plugin", name: "insBase" },
        { kind: "service", name: "ins:svc" },
      ],
    });
    expect(messageOf(error)).toContain('plugin "insBase", service "ins:svc"');
    expect(setups).toBe(0);
    expect(events).toEqual([]);
  });

  it("a failing setup runs the disposers after the state rollback and reports once", async () => {
    const engine = await open();
    const { installer, events, setupReports, teardownReports, dropped } = rig(engine);
    const boom = new Error("boom");
    const plugin: GwenPlugin = {
      name: "failing",
      setup() {
        onCleanup(() => {
          events.push("cleanup");
        });
        throw boom;
      },
    };

    const error = await thrownBy(installer.use(plugin, engine));

    expect(error).toBe(boom);
    expect(events).toEqual(["open", "rollback", "cleanup", "drop:failing"]);
    expect(setupReports).toHaveLength(1);
    expect(setupReports[0]?.error).toBe(boom);
    expect(teardownReports).toEqual([]);
    expect(dropped).toEqual(["failing"]);
    expect(installer.takeCleanup("failing")).toBeUndefined();
  });

  it("a throwing onCleanup does not replace the setup error", async () => {
    const engine = await open();
    const { installer, events, setupReports, teardownReports, dropped } = rig(engine);
    const boom = new Error("boom");
    const leak = new Error("cleanup leak");
    const plugin: GwenPlugin = {
      name: "leaky",
      setup() {
        onCleanup(() => {
          throw leak;
        });
        throw boom;
      },
    };

    const error = await thrownBy(installer.use(plugin, engine));

    expect(error).toBe(boom);
    expect(teardownReports).toEqual([leak]);
    expect(setupReports).toHaveLength(1);
    expect(dropped).toEqual(["leaky"]);
    expect(events).toEqual(["open", "rollback", "drop:leaky"]);
  });

  it("a throwing teardown is reported and the missing-key error is still thrown", async () => {
    const engine = await open();
    const { installer, events, setupReports, teardownReports, dropped } = rig(engine);
    const leak = new Error("cleanup leak");
    const late = new Error("teardown leak");
    const plugin: GwenPlugin = {
      name: "half",
      provides: ["ins:alpha"],
      setup() {
        onCleanup(() => {
          throw leak;
        });
      },
      teardown() {
        events.push("teardown");
        throw late;
      },
    };

    const error = await thrownBy(installer.use(plugin, engine));

    expect(error).toBeInstanceOf(GwenPluginProvideError);
    expect(error).toMatchObject({
      code: "CORE:PLUGIN_PROVIDE_MISSING",
      plugin: "half",
      keys: ["ins:alpha"],
    });
    expect(teardownReports).toEqual([leak, late]);
    expect(setupReports).toEqual([]);
    expect(dropped).toEqual(["half"]);
    expect(events).toEqual(["open", "rollback", "teardown", "drop:half"]);
  });

  it("takeCleanup hands the setup disposer once", async () => {
    const engine = await open();
    const { installer } = rig(engine);

    await installer.use({ name: "tidy", setup() {} }, engine);
    const first = installer.takeCleanup("tidy");
    const second = installer.takeCleanup("tidy");

    expect(typeof first).toBe("function");
    expect(second).toBeUndefined();
    expect(installer.takeCleanup("absent")).toBeUndefined();
  });

  it("a second use of an installing name returns the same promise", async () => {
    const engine = await open();
    const { installer, names } = rig(engine);
    let setups = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const plugin: GwenPlugin = {
      name: "slow",
      async setup() {
        setups += 1;
        await gate;
      },
    };

    const first = installer.use(plugin, engine);
    const second = installer.use(plugin, engine);
    expect(second).toBe(first);
    release();
    await first;
    await installer.use(plugin, engine);

    expect(setups).toBe(1);
    expect(names.has("slow")).toBe(true);
  });

  it("two installers with the same name in flight stay independent", async () => {
    const engine = await open();
    const one = rig(engine);
    const two = rig(engine);
    let setups = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const plugin: GwenPlugin = {
      name: "shared",
      async setup() {
        setups += 1;
        await gate;
      },
    };

    const first = one.installer.use(plugin, engine);
    const second = two.installer.use(plugin, engine);
    expect(second).not.toBe(first);
    release();
    await Promise.all([first, second]);

    expect(setups).toBe(2);
    expect(one.names.has("shared")).toBe(true);
    expect(two.names.has("shared")).toBe(true);
  });
});

describe("the registry behind the installer", () => {
  it("a throwing setup rejects with the same error and frees its key for the next plugin", async () => {
    const engine = await open();
    const boom = new Error("boom");
    let cleaned = 0;
    let captured: SetupHost | undefined;
    const reports: GwenErrorPayload[] = [];
    engine.errors.on((event) => {
      reports.push(event);
    });

    await expect(
      engine.use({
        name: "first",
        provides: ["ins:alpha"],
        setup(host) {
          captured = host;
          host.provide("ins:alpha", { n: 1 });
          onCleanup(() => {
            cleaned += 1;
          });
          throw boom;
        },
      }),
    ).rejects.toBe(boom);
    await engine.use({
      name: "second",
      provides: ["ins:alpha"],
      setup(host) {
        host.provide("ins:alpha", { n: 2 });
      },
    });
    let undeclared: unknown;
    try {
      captured?.provide("ins:alpha", { n: 3 });
    } catch (error: unknown) {
      undeclared = error;
    }

    expect(cleaned).toBe(1);
    const setupReports = reports.filter((event) => event.code === "CORE:PLUGIN_SETUP_ERROR");
    expect(setupReports).toHaveLength(1);
    expect(setupReports[0]?.error).toBe(boom);
    expect(engine.getStats().plugins).toEqual(["second"]);
    expect(engine.inject("ins:alpha")).toEqual({ n: 2 });
    expect(undeclared).toBeInstanceOf(GwenPluginProvideError);
    expect(undeclared).toMatchObject({
      code: "CORE:PLUGIN_PROVIDE_UNDECLARED",
      plugin: "first",
    });
  });

  it("a declared key never provided rejects and runs teardown once", async () => {
    const engine = await open();
    let torn = 0;
    let cleaned = 0;

    const error = await thrownBy(
      engine.use({
        name: "half",
        provides: ["ins:alpha", "ins:beta"],
        setup(host) {
          host.provide("ins:alpha", { n: 1 });
          onCleanup(() => {
            cleaned += 1;
          });
        },
        teardown() {
          torn += 1;
        },
      }),
    );

    expect(error).toBeInstanceOf(GwenPluginProvideError);
    expect(error).toMatchObject({
      code: "CORE:PLUGIN_PROVIDE_MISSING",
      plugin: "half",
      keys: ["ins:beta"],
    });
    expect(torn).toBe(1);
    expect(cleaned).toBe(1);
    expect(engine.getStats().plugins).toEqual([]);
    expect(engine.tryInject("ins:alpha")).toBeUndefined();
  });
});
