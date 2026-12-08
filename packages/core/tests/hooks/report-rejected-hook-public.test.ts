import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { GwenErrorPayload } from "@gwenjs/schema";
import * as core from "@gwenjs/core";
import { createEngine } from "@gwenjs/core/node";

declare module "@gwenjs/schema" {
  interface GwenRuntimeHooks {
    "plug-hook:fail": () => void;
  }
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

type Reporter = (engine: object | null, source: string, hook: string, result: unknown) => void;

function readExport(entry: object, name: string): unknown {
  return Reflect.get(entry, name);
}

function isReporter(value: unknown): value is Reporter {
  return typeof value === "function";
}

function reportRejectedHook(): Reporter {
  const value = readExport(core, "reportRejectedHook");
  expect(typeof value).toBe("function");
  if (!isReporter(value)) throw new Error("reportRejectedHook is not a function");
  return value;
}

function trackRejections(): { unhandled: unknown[]; stop: () => void } {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  return {
    unhandled,
    stop: () => {
      process.off("unhandledRejection", onUnhandled);
    },
  };
}

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

function readText(relative: string): string {
  return readFileSync(path.join(repoRoot, relative), "utf8");
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function snapValues(parsed: unknown, subpath: string): readonly string[] {
  if (typeof parsed !== "object" || parsed === null) return [];
  const entry: unknown = Reflect.get(parsed, subpath);
  if (typeof entry !== "object" || entry === null) return [];
  const values: unknown = Reflect.get(entry, "values");
  return isStringList(values) ? values : [];
}

function rootReadmeValues(readme: string): string {
  const start = readme.indexOf("### `.");
  const next = readme.indexOf("### `./", start + 1);
  const block = readme.slice(start, next === -1 ? undefined : next);
  return block.split("\n").find((row) => row.startsWith("Values:")) ?? "";
}

function frameworkCoreNames(source: string): string[] {
  const marker = '"@gwenjs/core": [';
  const start = source.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("],", start);
  const body = source.slice(start + marker.length, end);
  const names: string[] = [];
  for (const match of body.matchAll(/"([^"]+)"/g)) {
    const name = match[1];
    if (name !== undefined) names.push(name);
  }
  return names;
}

function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  expect(start).toBeGreaterThanOrEqual(0);
  const next = text.indexOf("\n### ", start + heading.length);
  return text.slice(start, next === -1 ? undefined : next);
}

describe("reportRejectedHook from @gwenjs/core", () => {
  it("reports a rejected hook with the six ErrorEvent fields", async () => {
    const report = reportRejectedHook();
    const tracked = trackRejections();
    const engine = await createEngine();
    const events: GwenErrorPayload[] = [];
    engine.errors.on((event) => {
      events.push(event);
    });
    const failure = new Error("hook failed");
    engine.hooks.hook("plug-hook:fail", () => Promise.reject(failure));
    const result: unknown = engine.hooks.callHook("plug-hook:fail");

    try {
      report(engine, "probe-plugin", "plug-hook:fail", result);
      await flush();
      expect(events).toHaveLength(1);
      expect(events[0]).toEqual({
        level: "error",
        code: "CORE:PLUGIN_RUNTIME_ERROR",
        message: "hook failed",
        source: "probe-plugin",
        error: failure,
        context: { frame: engine.frameCount, hook: "plug-hook:fail" },
      });
      expect(events[0]?.target).toBeUndefined();
      expect(tracked.unhandled).toEqual([]);
    } finally {
      tracked.stop();
      await engine.stop();
    }
  });

  it("emits nothing for a sync return, a null engine or a resolved promise", async () => {
    const report = reportRejectedHook();
    const tracked = trackRejections();
    const engine = await createEngine();
    const events: GwenErrorPayload[] = [];
    engine.errors.on((event) => {
      events.push(event);
    });
    const rejection = Promise.reject(new Error("null engine"));
    const caught = rejection.catch(() => undefined);

    try {
      report(engine, "probe-plugin", "hook:sync", undefined);
      await flush();
      expect(events).toEqual([]);

      report(null, "probe-plugin", "hook:null", rejection);
      await flush();
      await caught;
      expect(events).toEqual([]);

      report(engine, "probe-plugin", "hook:ok", Promise.resolve("done"));
      await flush();
      expect(events).toEqual([]);
      expect(tracked.unhandled).toEqual([]);
    } finally {
      tracked.stop();
      await engine.stop();
    }
  });

  it("emits two events for two rejections", async () => {
    const report = reportRejectedHook();
    const tracked = trackRejections();
    const engine = await createEngine();
    const events: GwenErrorPayload[] = [];
    engine.errors.on((event) => {
      events.push(event);
    });
    const first = new Error("first rejection");
    const second = new Error("second rejection");

    try {
      report(engine, "probe-plugin", "hook:one", Promise.reject(first));
      report(engine, "probe-plugin", "hook:two", Promise.reject(second));
      await flush();
      expect(events.map((event) => event.error)).toEqual([first, second]);
      expect(tracked.unhandled).toEqual([]);
    } finally {
      tracked.stop();
      await engine.stop();
    }
  });

  it("lists both names in the snapshot, the README and the framework entries", () => {
    const parsed: unknown = JSON.parse(readText("packages/core/public-api.snap.json"));
    const names = ["asFullEngine", "reportRejectedHook"];
    expect(snapValues(parsed, ".")).toEqual(expect.arrayContaining(names));
    expect(snapValues(parsed, "./internal")).toEqual(expect.arrayContaining(names));
    const values = rootReadmeValues(readText("packages/core/README.md"));
    expect(values).toContain("`asFullEngine`");
    expect(values).toContain("`reportRejectedHook`");
    expect(
      frameworkCoreNames(
        readText("packages/plugin-conformance/src/framework-entries.generated.ts"),
      ),
    ).toEqual(expect.arrayContaining(names));
  });

  it("documents both names in the English and French custom-plugin pages", () => {
    const en = section(readText("docs/kit/custom-plugin.md"), "### `tryUseEngine()`");
    const fr = section(readText("docs/fr/kit/custom-plugin.md"), "### `tryUseEngine()`");
    expect(en.includes("reportRejectedHook") && en.includes("asFullEngine")).toBe(true);
    expect(en).toContain("@gwenjs/core");
    expect(fr.includes("reportRejectedHook") && fr.includes("asFullEngine")).toBe(true);
    expect(fr).toContain("@gwenjs/core");
  });
});
