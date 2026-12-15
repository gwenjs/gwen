import { readFile } from "node:fs/promises";
import nodeModule, { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { ConformanceErrorCodes } from "@gwenjs/plugin-conformance";
import { runPluginConformance } from "@gwenjs/plugin-conformance/runtime";
import { ensureEngineEntryHook } from "../../src/runtime/engine-entry-hook.js";
import { withPrivateTmpdir, writeDeep } from "../helpers/fixture.js";
import { factorySource, findingsWithCode, spec, writePluginPackage } from "../helpers/runtime.js";

/** Key a built fixture file sets on `globalThis` with the marker of the core copy it reached. */
const MARKER_KEY = "__gwenEntryHookMarker";

/** Guard key of the hook, as the contract names it. */
const GUARD_KEY = Symbol.for("@gwenjs/plugin-conformance/engine-entry-hook");

/** Read the marker a fixture file set, and remove it. */
function takeMarker(): unknown {
  const marker: unknown = Reflect.get(globalThis, MARKER_KEY);
  Reflect.deleteProperty(globalThis, MARKER_KEY);
  return marker;
}

/** A fake `@gwenjs/core` at `<dir>/node_modules/<parent>/@gwenjs/core` whose entries export `value`. */
async function writeFakeCore(dir: string, parent: string, value: string): Promise<void> {
  const base = `${parent}node_modules/@gwenjs/core`;
  const manifest = { name: "@gwenjs/core", version: "1.0.0", type: "module" };
  await writeDeep(
    dir,
    `${base}/package.json`,
    `${JSON.stringify({ ...manifest, exports: { ".": "./index.js", "./system": "./system.js" } })}\n`,
  );
  const source = `export const value = ${JSON.stringify(value)};\n`;
  await writeDeep(dir, `${base}/index.js`, source);
  await writeDeep(dir, `${base}/system.js`, source);
}

/** A built package at `<dir>/<where>` whose entry runs `source`. */
async function writeBuilt(dir: string, where: string, name: string, source: string): Promise<void> {
  const manifest = {
    name,
    version: "1.0.0",
    type: "module",
    exports: { ".": { import: "./dist/index.js" } },
  };
  await writeDeep(dir, `${where}/package.json`, `${JSON.stringify(manifest)}\n`);
  await writeDeep(dir, `${where}/dist/index.js`, source);
}

/** Source of a dependency dist that imports `id` and publishes its `value`. */
function dependencySource(id: string): string {
  return `import { value } from ${JSON.stringify(id)};\nglobalThis.${MARKER_KEY} = value;\nexport const reached = value;\n`;
}

/** A plugin whose dist imports `@fixture/dep`, with that dependency built from `depSource`. */
async function writePluginWithDependency(dir: string, depSource: string): Promise<void> {
  await writePluginPackage(dir, {
    name: "@fixture/plugin",
    files: {
      "dist/index.js": `import "@fixture/dep";\n${factorySource("Plugin")}`,
    },
  });
  await writeBuilt(dir, "node_modules/@fixture/dep", "@fixture/dep", depSource);
}

describe("runPluginConformance #gwen entry hook", () => {
  it("loads a plugin whose dependency imports a #gwen entry", async () => {
    await withPrivateTmpdir(async (dir) => {
      await writeFakeCore(dir, "", "A");
      await writePluginWithDependency(dir, dependencySource("#gwen/system"));

      const report = await runPluginConformance(spec({ root: dir }));

      expect(findingsWithCode(report, ConformanceErrorCodes.INVALID_SPEC)).toEqual([]);
      expect(takeMarker()).toBe("A");
    });
  });

  it("gives the dependency the core copy installed in its own node_modules", async () => {
    await withPrivateTmpdir(async (dir) => {
      await writeFakeCore(dir, "", "A");
      await writeFakeCore(dir, "node_modules/@fixture/dep/", "B");
      await writePluginWithDependency(dir, dependencySource("#gwen/system"));

      const report = await runPluginConformance(spec({ root: dir }));

      expect(findingsWithCode(report, ConformanceErrorCodes.INVALID_SPEC)).toEqual([]);
      expect(takeMarker()).toBe("B");
    });
  });

  it("fails on an unknown #gwen id and names it", async () => {
    await withPrivateTmpdir(async (dir) => {
      await writeFakeCore(dir, "", "A");
      await writePluginWithDependency(dir, dependencySource("#gwen/nope"));

      const report = await runPluginConformance(spec({ root: dir }));
      const findings = findingsWithCode(report, ConformanceErrorCodes.INVALID_SPEC);

      expect(findings).toHaveLength(1);
      expect(findings[0]?.message).toContain("#gwen/nope");
    });
  });

  it("loads a base package whose dist imports a #gwen entry", async () => {
    await withPrivateTmpdir(async (dir) => {
      await writeFakeCore(dir, "", "TOP");
      await writeFakeCore(dir, "node_modules/@fixture/base/", "BASE");
      await writePluginPackage(dir, {
        name: "@fixture/plugin",
        gwen: { extends: ["@fixture/base"] },
        files: { "dist/index.js": factorySource("Plugin") },
      });
      await writeBuilt(
        dir,
        "node_modules/@fixture/base",
        "@fixture/base",
        `import { value } from "#gwen/core";\nexport function Base() {\n  globalThis.${MARKER_KEY} = value;\n  return { name: "Base", setup() {} };\n}\n`,
      );

      const report = await runPluginConformance(
        spec({ root: dir, bases: [{ packageName: "@fixture/base", export: "Base" }] }),
      );

      expect(findingsWithCode(report, ConformanceErrorCodes.INVALID_SPEC)).toEqual([]);
      expect(takeMarker()).toBe("BASE");
    });
  });

  it("names the unknown #gwen id when a base fails to load", async () => {
    await withPrivateTmpdir(async (dir) => {
      await writeFakeCore(dir, "", "TOP");
      await writePluginPackage(dir, {
        name: "@fixture/plugin",
        gwen: { extends: ["@fixture/base"] },
        files: { "dist/index.js": factorySource("Plugin") },
      });
      await writeBuilt(
        dir,
        "node_modules/@fixture/base",
        "@fixture/base",
        `import { value } from "#gwen/nope";\nexport function Base() {\n  return { name: "Base", setup() {}, value };\n}\n`,
      );

      const report = await runPluginConformance(
        spec({ root: dir, bases: [{ packageName: "@fixture/base", export: "Base" }] }),
      );
      const findings = findingsWithCode(report, ConformanceErrorCodes.INVALID_SPEC);

      expect(findings).toHaveLength(1);
      expect(findings[0]?.message).toContain("#gwen/nope");
    });
  });

  it("resolves each tree to its own core copy across two loads", async () => {
    const markers: unknown[] = [];
    for (const value of ["ONE", "TWO"]) {
      await withPrivateTmpdir(async (dir) => {
        await writeFakeCore(dir, "", value);
        await writePluginWithDependency(dir, dependencySource("#gwen/system"));
        const report = await runPluginConformance(spec({ root: dir }));
        expect(findingsWithCode(report, ConformanceErrorCodes.INVALID_SPEC)).toEqual([]);
        markers.push(takeMarker());
      });
    }

    expect(markers).toEqual(["ONE", "TWO"]);
  });

  it("reports INVALID_SPEC without registerHooks instead of throwing", async () => {
    const nodeModule: unknown = createRequire(import.meta.url)("node:module");
    if (
      typeof nodeModule !== "function" &&
      (typeof nodeModule !== "object" || nodeModule === null)
    ) {
      throw new Error("node:module is not an object");
    }
    const registerHooks: unknown = Reflect.get(nodeModule, "registerHooks");
    const hadGuard = Reflect.has(globalThis, GUARD_KEY);
    const guard: unknown = Reflect.get(globalThis, GUARD_KEY);
    try {
      Reflect.deleteProperty(nodeModule, "registerHooks");
      Reflect.deleteProperty(globalThis, GUARD_KEY);
      await withPrivateTmpdir(async (dir) => {
        await writePluginPackage(dir, {
          name: "@fixture/plugin",
          files: { "dist/index.js": factorySource("Plugin") },
        });

        const report = await runPluginConformance(spec({ root: dir }));
        const findings = findingsWithCode(report, ConformanceErrorCodes.INVALID_SPEC);

        expect(report.checks).toEqual([]);
        expect(findings).toHaveLength(1);
        expect(findings[0]?.message).toContain("module.registerHooks");
        expect(findings[0]?.message).toContain("22.15");
      });
    } finally {
      Reflect.set(nodeModule, "registerHooks", registerHooks);
      if (hadGuard) Reflect.set(globalThis, GUARD_KEY, guard);
      else Reflect.deleteProperty(globalThis, GUARD_KEY);
    }
  });

  it("a second call skips registerHooks", () => {
    const spy = vi.spyOn(nodeModule, "registerHooks");
    try {
      expect(ensureEngineEntryHook()).toBeUndefined();
      const afterFirst = spy.mock.calls.length;
      expect(ensureEngineEntryHook()).toBeUndefined();
      expect(spy.mock.calls.length).toBe(afterFirst);
      expect(Object.getOwnPropertyDescriptor(globalThis, GUARD_KEY)).toEqual({
        value: true,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("declares the Node floor of registerHooks", async () => {
    const text = await readFile(new URL("../../package.json", import.meta.url), "utf8");
    const manifest: unknown = JSON.parse(text);

    expect(manifest).toMatchObject({ engines: { node: ">=22.15" } });
  });
});
