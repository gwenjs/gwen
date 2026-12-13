import { afterEach, describe, expect, it } from "vitest";
import type { GwenEngineBase, GwenExtensionApi, GwenPluginRequires } from "@gwenjs/schema";
import type { GwenPlugin } from "../../src/engine/engine-types.js";
import type { GwenEngine } from "../../src/engine/types/engine.js";
import { hotReplacePlugin, type GwenHotReport } from "../../src/hmr-entry.js";
import { createEngine } from "../../src/node.js";
import { defineSystem, onUpdate, useService } from "../../src/system/runtime/define-system";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    "x6:svc": { readonly n: number };
    "x6:ext": { readonly n: number };
  }
  interface GwenPluginRegistry {
    x6base: { readonly extensionApi: { readonly major: number } };
    x6e1: {};
    x6e2: {};
    x6e3: {};
  }
}

const engines: GwenEngine[] = [];
const stopWatching: Array<() => void> = [];

async function boot(): Promise<GwenEngine> {
  const engine = await createEngine();
  engines.push(engine);
  return engine;
}

afterEach(async () => {
  for (const stop of stopWatching.splice(0)) stop();
  for (const engine of engines.splice(0)) await engine.stop();
});

const api = (major: number): GwenExtensionApi => ({ major, minor: 0 });

const applied = (name: string, count: number): GwenHotReport => ({
  status: "applied",
  kind: "plugin",
  name,
  count,
});

/** A base named `x6base` that provides `x6:svc`. */
function basePlugin(n: number, log: string[], tag: string, major = 1): GwenPlugin {
  return {
    name: "x6base",
    provides: ["x6:svc"],
    extensionApi: api(major),
    setup(host: GwenEngineBase) {
      log.push(`${tag} setup`);
      host.provide("x6:svc", { n });
    },
    teardown() {
      log.push(`${tag} teardown`);
    },
  };
}

const onBase = (major: number): GwenPluginRequires => ({
  plugins: [{ name: "x6base", extensionApi: api(major) }],
});

function member(
  name: "x6e1" | "x6e2" | "x6e3",
  log: string[],
  requires: GwenPluginRequires,
  body: (host: GwenEngineBase) => void = () => {},
  provides?: GwenPlugin["provides"],
  hot?: GwenPlugin["hot"],
): GwenPlugin {
  return {
    name,
    requires,
    ...(provides === undefined ? {} : { provides }),
    ...(hot === undefined ? {} : { hot }),
    setup(host: GwenEngineBase) {
      log.push(`${name} setup`);
      body(host);
    },
    teardown() {
      log.push(`${name} teardown`);
    },
  };
}

describe.runIf(__GWEN_DEV__)(
  "hotReplacePlugin with plugins that require the swapped plugin",
  () => {
    it("swapping a base re-installs its extension dependents in install order", async () => {
      const engine = await boot();
      const log: string[] = [];
      await engine.use(member("x6e3", log, {}));
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(member("x6e1", log, onBase(1)));
      await engine.use(member("x6e2", log, onBase(1)));
      log.length = 0;

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(report).toEqual(applied("x6base", 1));
      expect(log).toEqual([
        "x6e2 teardown",
        "x6e1 teardown",
        "old teardown",
        "new setup",
        "x6e1 setup",
        "x6e2 setup",
      ]);
      expect(engine.getStats().plugins).toEqual(["x6e3", "x6base", "x6e1", "x6e2"]);
      expect(engine.inject("x6:svc")).toEqual({ n: 2 });
    });

    it("a dependent of a dependent is re-installed, deepest first on the way down", async () => {
      const engine = await boot();
      const log: string[] = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(member("x6e1", log, onBase(1)));
      await engine.use(member("x6e2", log, { plugins: ["x6e1"] }));
      log.length = 0;

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(report).toEqual(applied("x6base", 1));
      expect(log).toEqual([
        "x6e2 teardown",
        "x6e1 teardown",
        "old teardown",
        "new setup",
        "x6e1 setup",
        "x6e2 setup",
      ]);
      expect(engine.getStats().plugins).toEqual(["x6base", "x6e1", "x6e2"]);
    });

    it("an extension that also requires a service of the base is re-installed, not a blocker", async () => {
      const engine = await boot();
      const log: string[] = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(member("x6e1", log, { ...onBase(1), services: ["x6:svc"] }));
      log.length = 0;

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(report).toEqual(applied("x6base", 1));
      expect(log).toEqual(["x6e1 teardown", "old teardown", "new setup", "x6e1 setup"]);
    });

    it("a plugin outside the cascade that requires a service of an extension reloads plugin-in-use and removes nothing", async () => {
      const engine = await boot();
      const log: string[] = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(
        member(
          "x6e1",
          log,
          onBase(1),
          (host) => {
            host.provide("x6:ext", { n: 1 });
          },
          ["x6:ext"],
        ),
      );
      await engine.use(member("x6e3", log, { services: ["x6:ext"] }));
      const before = [...engine.getStats().plugins];
      log.length = 0;

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(report).toEqual({
        status: "reload",
        kind: "plugin",
        name: "x6base",
        reason: "plugin-in-use",
        detail: "x6e3",
      });
      expect(log).toEqual([]);
      expect([...engine.getStats().plugins]).toEqual(before);
    });

    it("a base swap whose new major breaks an extension reloads with extension-api-mismatch and installs nothing more", async () => {
      const engine = await boot();
      const log: string[] = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(member("x6e1", log, onBase(1)));
      await engine.use(member("x6e2", log, { plugins: ["x6e1"] }));
      log.length = 0;

      const codes: string[] = [];
      const messages: string[] = [];
      stopWatching.push(
        engine.errors.on((event) => {
          codes.push(event.code);
          messages.push(event.message);
        }),
      );

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new", 2));

      expect(report).toMatchObject({
        status: "reload",
        kind: "plugin",
        name: "x6base",
        reason: "extension-api-mismatch",
        detail: expect.stringContaining("x6e1"),
      });
      expect(log).toEqual(["x6e2 teardown", "x6e1 teardown", "old teardown", "new setup"]);
      expect(engine.getStats().plugins).toEqual(["x6base"]);
      expect(codes).toEqual(["CORE:PLUGIN_RUNTIME_ERROR"]);
      expect(messages).toEqual([
        `[x6e1] install rejected: [engine.use()] Plugin "x6e1" needs extension API 1.0 of "x6base", which provides 2.0.
Fix: Install a version of the base whose extension API has the same major and an equal or higher minor, or a version of the extension built for the installed base.
See https://gwenjs.github.io/gwen/api/errors#core-plugin-extension-api-mismatch (CORE:PLUGIN_EXTENSION_API_MISMATCH)`,
      ]);
    });

    it("an extension whose teardown fails while the swap runs reloads plugin-swap-failed and installs nothing more", async () => {
      const engine = await boot();
      const log: string[] = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(member("x6e1", log, onBase(1)));
      await engine.use({
        name: "x6e2",
        requires: { plugins: ["x6e1"] },
        setup() {
          log.push("x6e2 setup");
        },
        async teardown() {
          log.push("x6e2 teardown");
          // Installed after the plan, so it is not a member. unuse of x6e1 then rejects.
          await engine.use({
            name: "x6e3",
            requires: { plugins: ["x6e1"] },
            setup() {},
            teardown() {},
          });
        },
      });
      log.length = 0;

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(report).toEqual({
        status: "reload",
        kind: "plugin",
        name: "x6base",
        reason: "plugin-swap-failed",
        detail:
          'x6e1: [engine.unuse()] Cannot unuse "x6e1": required by "x6e3".\nFix: Unuse the dependent plugins first, last installed first.\nSee https://gwenjs.github.io/gwen/api/errors#core-plugin-in-use (CORE:PLUGIN_IN_USE)',
      });
      expect(log).toEqual(["x6e2 teardown"]);
      expect(engine.getStats().plugins).toEqual(["x6base", "x6e1", "x6e3"]);
    });

    it("an extension whose setup throws reloads plugin-swap-failed and installs the next one no more", async () => {
      const engine = await boot();
      const log: string[] = [];
      const codes: string[] = [];
      let installs = 0;
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(
        member("x6e1", log, onBase(1), () => {
          installs += 1;
          if (installs > 1) throw new Error("x6e1 setup failed");
        }),
      );
      await engine.use(member("x6e2", log, { plugins: ["x6e1"] }));
      log.length = 0;
      stopWatching.push(
        engine.errors.on((event) => {
          codes.push(event.code);
        }),
      );

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(report).toEqual({
        status: "reload",
        kind: "plugin",
        name: "x6base",
        reason: "plugin-swap-failed",
        detail: "x6e1: x6e1 setup failed",
      });
      expect(log).toEqual([
        "x6e2 teardown",
        "x6e1 teardown",
        "old teardown",
        "new setup",
        "x6e1 setup",
      ]);
      expect(codes).toEqual(["CORE:PLUGIN_SETUP_ERROR"]);
      expect(engine.getStats().plugins).toEqual(["x6base"]);
    });

    it("a new base whose setup throws reloads plugin-swap-failed while an extension waits", async () => {
      const engine = await boot();
      const log: string[] = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(member("x6e1", log, onBase(1)));
      log.length = 0;
      const next: GwenPlugin = {
        name: "x6base",
        provides: ["x6:svc"],
        extensionApi: api(1),
        setup() {
          log.push("new setup");
          throw new Error("base setup failed");
        },
      };

      const report = await hotReplacePlugin(engine, "x6base", next);

      expect(report).toEqual({
        status: "reload",
        kind: "plugin",
        name: "x6base",
        reason: "plugin-swap-failed",
        detail: "x6base was not installed",
      });
      expect(log).toEqual(["x6e1 teardown", "old teardown", "new setup"]);
      expect(engine.getStats().plugins).toEqual([]);
    });

    it("a system that read a service of an extension is built again and sees the new service", async () => {
      const engine = await boot();
      const log: string[] = [];
      let generation = 0;
      const seen: number[] = [];
      const Reader = defineSystem("X6ExtReader", () => {
        const svc = useService("x6:ext");
        onUpdate(() => {
          seen.push(svc.n);
        });
      });
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(
        member(
          "x6e1",
          log,
          onBase(1),
          (host) => {
            generation += 1;
            host.provide("x6:ext", { n: generation });
          },
          ["x6:ext"],
        ),
      );
      await engine.use(Reader());
      await engine.advance(0.016);

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));
      await engine.advance(0.016);

      expect(report).toEqual(applied("x6base", 1));
      expect(seen).toEqual([1, 2]);
    });

    it("an extension that read a service of the base in its setup sees the new service", async () => {
      const engine = await boot();
      const log: string[] = [];
      const seen: number[] = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(
        member("x6e1", log, onBase(1), () => {
          seen.push(useService("x6:svc").n);
        }),
      );

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(report).toEqual(applied("x6base", 1));
      expect(seen).toEqual([1, 2]);
    });

    it("a soft consumer of an extension service sees removed then provided with reason hot-replace", async () => {
      const engine = await boot();
      const log: string[] = [];
      const events: string[] = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(
        member(
          "x6e1",
          log,
          onBase(1),
          (host) => {
            host.provide("x6:ext", { n: 1 });
          },
          ["x6:ext"],
        ),
      );
      await engine.use(
        member("x6e3", log, { optional: ["x6:ext"] }, (host) => {
          host.hooks.hook("service:removed", (event) => {
            if (event.key === "x6:ext") events.push(`removed:${event.reason}`);
          });
          host.hooks.hook("service:provided", (event) => {
            if (event.key === "x6:ext") events.push(`provided:${event.reason}`);
          });
        }),
      );

      await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(events).toEqual(["removed:hot-replace", "provided:hot-replace"]);
    });

    it("hot.save of an extension runs before any teardown and hot.restore after its own setup", async () => {
      const engine = await boot();
      const log: string[] = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(
        member("x6e1", log, onBase(1), () => {}, undefined, {
          save() {
            log.push("x6e1 save");
            return { score: 9 };
          },
          restore(state) {
            log.push(`x6e1 restore ${JSON.stringify(state)}`);
          },
        }),
      );
      await engine.use(
        member("x6e2", log, onBase(1), () => {}, undefined, {
          save() {
            log.push("x6e2 save");
            return { lives: 3 };
          },
          restore(state) {
            log.push(`x6e2 restore ${JSON.stringify(state)}`);
          },
        }),
      );
      log.length = 0;

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(log).toEqual([
        "x6e1 save",
        "x6e2 save",
        "x6e2 teardown",
        "x6e1 teardown",
        "old teardown",
        "new setup",
        "x6e1 setup",
        'x6e1 restore {"score":9}',
        "x6e2 setup",
        'x6e2 restore {"lives":3}',
      ]);
      expect(report).toEqual(applied("x6base", 1));
    });

    it("an extension whose hot.save throws is reported by name and its state is not restored", async () => {
      const engine = await boot();
      const log: string[] = [];
      const notes: Array<{
        code: string;
        name: string | undefined;
        source: string | undefined;
        phase: unknown;
      }> = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(
        member("x6e1", log, onBase(1), () => {}, undefined, {
          save() {
            throw new Error("save failed");
          },
          restore() {
            log.push("x6e1 restore");
          },
        }),
      );
      stopWatching.push(
        engine.errors.on((event) => {
          notes.push({
            code: event.code,
            name: event.target?.name,
            source: event.source,
            phase: event.context?.["phase"],
          });
        }),
      );

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(report).toEqual({ ...applied("x6base", 1), detail: "hot state not restored" });
      expect(notes).toEqual([
        { code: "CORE:PLUGIN_RUNTIME_ERROR", name: "x6e1", source: "x6e1", phase: "teardown" },
      ]);
      expect(log).not.toContain("x6e1 restore");
    });

    it("an extension whose hot.restore throws is reported by name and the next extension is still installed", async () => {
      const engine = await boot();
      const log: string[] = [];
      const notes: Array<{
        code: string;
        name: string | undefined;
        source: string | undefined;
        phase: unknown;
      }> = [];
      await engine.use(basePlugin(1, log, "old"));
      await engine.use(
        member("x6e1", log, onBase(1), () => {}, undefined, {
          save: () => ({ score: 9 }),
          restore() {
            throw new Error("restore failed");
          },
        }),
      );
      await engine.use(member("x6e2", log, onBase(1)));
      log.length = 0;
      stopWatching.push(
        engine.errors.on((event) => {
          notes.push({
            code: event.code,
            name: event.target?.name,
            source: event.source,
            phase: event.context?.["phase"],
          });
        }),
      );

      const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

      expect(report).toEqual({ ...applied("x6base", 1), detail: "hot state not restored" });
      expect(notes).toEqual([
        { code: "CORE:PLUGIN_RUNTIME_ERROR", name: "x6e1", source: "x6e1", phase: "setup" },
      ]);
      expect(log).toContain("x6e2 setup");
    });

    it("a stop() during the teardown of an extension reports reload engine-not-running and emits no error", async () => {
      const engine = await boot();
      const log: string[] = [];
      let stopping = Promise.resolve();
      // Held so stop() does not tear the base down before the swap log is read.
      let releaseHeld: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        releaseHeld = resolve;
      });
      try {
        await engine.use(basePlugin(1, log, "old"));
        const lower = member("x6e1", log, onBase(1));
        const lowerTeardown = lower.teardown;
        await engine.use({
          name: "x6e1",
          requires: onBase(1),
          setup(host: GwenEngineBase) {
            lower.setup(host);
          },
          teardown() {
            lowerTeardown?.();
            return held;
          },
        });
        await engine.use({
          name: "x6e2",
          requires: { plugins: ["x6e1"] },
          setup() {
            log.push("x6e2 setup");
          },
          teardown() {
            log.push("x6e2 teardown");
            stopping = engine.stop();
          },
        });
        log.length = 0;
        const codes: string[] = [];
        stopWatching.push(
          engine.errors.on((event) => {
            codes.push(event.code);
          }),
        );

        const report = await hotReplacePlugin(engine, "x6base", basePlugin(2, log, "new"));

        expect(report).toEqual({
          status: "reload",
          kind: "plugin",
          name: "x6base",
          reason: "engine-not-running",
        });
        expect(log[0]).toBe("x6e2 teardown");
        expect(log).not.toContain("old teardown");
        expect(log).not.toContain("new setup");
        expect(log).not.toContain("x6e1 setup");
        expect(codes).toEqual([]);
      } finally {
        releaseHeld();
        await stopping;
      }
    });
  },
);
