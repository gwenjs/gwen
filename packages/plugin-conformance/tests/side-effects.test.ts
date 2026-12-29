import { readdir } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import type { ConformanceFinding, ConformanceReport } from "@gwenjs/plugin-conformance";
import {
  editManifest,
  fixtureOpener,
  manifestExports,
  SLOW_TEST_MS,
  withPrivateTmpdir,
  writeDeep,
} from "./helpers/fixture.js";

const openFixture = fixtureOpener();

const CODE: string = "CONFORMANCE:SIDE_EFFECTS";
const ROOT_ENTRY = '"@fixture/good-plugin"';
const MODULE_ENTRY = '"@fixture/good-plugin/module"';

/** The clean fixture with `sideEffects` set (left out for `undefined`) and `files` written. */
async function openPlugin(
  sideEffects: unknown,
  files: Readonly<Record<string, string>> = {},
): Promise<string> {
  const { root } = await openFixture();
  await editManifest(root, (manifest) => {
    if (sideEffects === undefined) delete manifest.sideEffects;
    else manifest.sideEffects = sideEffects;
  });
  for (const [relative, body] of Object.entries(files)) await writeDeep(root, relative, body);
  return root;
}

function run(root: string, profile: "plugin" | "package" = "plugin"): Promise<ConformanceReport> {
  return checkPluginPackage({ root, profile });
}

function sideEffectsOf(report: ConformanceReport): ConformanceFinding[] {
  return report.findings.filter((finding) => String(finding.code) === CODE);
}

function messagesOf(report: ConformanceReport): string[] {
  return sideEffectsOf(report)
    .map((finding) => finding.message)
    .sort();
}

function expectClean(report: ConformanceReport): void {
  expect(report.checks).toContain("side-effects");
  expect(messagesOf(report)).toEqual([]);
}

/** Run `body` with `NODE_ENV` unset, then put the value of the test run back. */
async function withoutNodeEnv(body: () => Promise<void>): Promise<void> {
  const previous = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    await body();
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
}

describe("side-effects check", () => {
  it("names entries lacking sideEffects", { timeout: SLOW_TEST_MS }, async () => {
    for (const value of [undefined, true]) {
      const root = await openPlugin(value);
      await editManifest(root, (manifest) => {
        Object.assign(manifestExports(manifest), { "./package.json": "./package.json" });
      });

      const messages = messagesOf(await run(root));

      expect(messages).toHaveLength(2);
      expect(messages.filter((message) => message.includes(ROOT_ENTRY))).toHaveLength(1);
      expect(messages.filter((message) => message.includes(MODULE_ENTRY))).toHaveLength(1);
    }
  });

  it("names unlisted code left", { timeout: SLOW_TEST_MS }, async () => {
    const root = await openPlugin(["./dist/index.js", "./dist/register.js"], {
      "dist/index.js": 'import "./register.js";\nexport const ready = true;\n',
      "dist/register.js": 'import { mark } from "./mark.js";\nglobalThis.gwenMarked = mark();\n',
      "dist/mark.js": "export function mark() {\n  return 1;\n}\n",
    });

    const messages = messagesOf(await run(root));

    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(ROOT_ENTRY);
    expect(messages[0]).toContain("dist/mark.js");
    expect(messages[0]).not.toContain("dist/register.js");
  });

  it("accepts covered code", { timeout: SLOW_TEST_MS }, async () => {
    const pure = await openPlugin(false, {
      "dist/index.js": "globalThis.gwenLoaded = true;\nexport const ready = true;\n",
    });
    const listed = await openPlugin(["./dist/index.js", "dist/**/effect-?.{js,mjs}", "mark*.js"], {
      "dist/index.js": 'import "./effects/deep/effect-a.js";\nexport const ready = true;\n',
      "dist/effects/deep/effect-a.js":
        'import { mark } from "../../mark.js";\nglobalThis.gwenMarked = mark();\n',
      "dist/mark.js": "export function mark() {\n  return 1;\n}\n",
    });

    expectClean(await run(pure));
    expectClean(await run(listed));
  });

  it("bundles external imports", { timeout: SLOW_TEST_MS }, async () => {
    const root = await openPlugin(["./dist/index.js"], {
      "dist/index.js": [
        'import { useActor } from "#gwen/actor";',
        'import { useBox } from "#gwen/visual";',
        'import { useHudText } from "#gwen/hud";',
        'import { createEngine } from "@gwenjs/core";',
        'import { Vector3 } from "three";',
        "export const ready = true;",
        "globalThis.gwenUses = [useActor, useBox, useHudText, createEngine, Vector3];",
        "",
      ].join("\n"),
    });

    expectClean(await run(root));
  });

  it("reports an unbundlable entry", { timeout: SLOW_TEST_MS }, async () => {
    const root = await openPlugin(false, {
      "dist/module.js": 'import "./missing.js";\nexport default function setup() {}\n',
    });

    const messages = messagesOf(await run(root));

    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(MODULE_ENTRY);
    expect(messages[0]).toContain("missing.js");
  });

  it("runs only on clean exports", { timeout: SLOW_TEST_MS }, async () => {
    const clean = await openPlugin(false);
    const broken = await openPlugin(undefined);
    await editManifest(broken, (manifest) => {
      manifestExports(manifest)["./gone"] = { import: "./dist/gone.js" };
    });
    const before = await readdir(clean, { recursive: true });

    const [ran, left] = await withPrivateTmpdir(async (dir) => {
      const report = await run(clean);
      const scratch = await readdir(dir);
      return [report, scratch.filter((name) => name.startsWith("gwen-conformance-"))] as const;
    });
    const skipped = [await run(broken), await run(clean, "package")];

    expect(ran.checks).toContain("side-effects");
    expect(left).toEqual([]);
    expect(await readdir(clean, { recursive: true })).toEqual(before);
    for (const report of skipped) {
      expect(report.checks).not.toContain("side-effects");
      expect(sideEffectsOf(report)).toEqual([]);
    }
  });

  it("leaves NODE_ENV unset", { timeout: SLOW_TEST_MS }, async () => {
    const root = await openPlugin(false);

    await withoutNodeEnv(async () => {
      expectClean(await run(root));
      expect(process.env.NODE_ENV).toBeUndefined();
    });
  });

  it("keeps NODE_ENV on two checks", { timeout: SLOW_TEST_MS }, async () => {
    // Enough modules for the first check to still build when the second one starts.
    const parts = Array.from({ length: 400 }, (_, index) => index);
    const slow = await openPlugin(false, {
      "dist/index.js": `${parts.map((i) => `import "./part-${i}.js";\n`).join("")}export {};\n`,
      ...Object.fromEntries(parts.map((i) => [`dist/part-${i}.js`, `export const part = ${i};\n`])),
    });
    const quick = await openPlugin(false);

    await withoutNodeEnv(async () => {
      const first = run(slow);
      await vi.waitFor(() => expect(process.env.NODE_ENV).toBe("production"), { interval: 1 });
      const reports = await Promise.all([first, run(quick)]);

      reports.forEach(expectClean);
      expect(process.env.NODE_ENV).toBeUndefined();
    });
  });

  it("says the cause of a failed bundle", { timeout: SLOW_TEST_MS }, async () => {
    const root = await openPlugin(false, {
      "dist/bad.json": "{ not json",
      "dist/module.js": 'import bad from "./bad.json";\nexport default () => bad;\n',
    });

    const messages = messagesOf(await run(root));

    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("builtin:vite-json");
    expect(messages[0]).toContain("key must be a string at line 1 column 3");
  });

  it("skips entries no condition reaches", { timeout: SLOW_TEST_MS }, async () => {
    const files = {
      "dist/server.js":
        'import { mark } from "./mark.js";\nglobalThis.gwenMarked = mark();\nexport {};\n',
      "dist/mark.js": "export function mark() {\n  return 1;\n}\n",
      "dist/server.cjs": "globalThis.gwenLoaded = true;\n",
    };
    const entries = {
      "./node": { node: "./dist/server.js" },
      "./require": { require: "./dist/server.cjs" },
      "./nested": { import: { node: "./dist/server.js" } },
      "./fallback": { node: "./dist/index.js", default: "./dist/server.js" },
    };
    const reached = ["module", "browser", "production"].map((condition) => [
      `./by-${condition}`,
      { [condition]: "./dist/server.js" },
    ]);
    const open = async (sideEffects: unknown): Promise<string> => {
      const root = await openPlugin(sideEffects, files);
      await editManifest(root, (manifest) => {
        Object.assign(manifestExports(manifest), entries, Object.fromEntries(reached));
      });
      return root;
    };
    const named = (messages: readonly string[]): string[] =>
      messages.map((message) => /"@fixture\/good-plugin([^"]*)"/.exec(message)?.[1] ?? "").sort();

    const effects = messagesOf(await run(await open(["./dist/server.js"])));
    const unlisted = messagesOf(await run(await open(undefined)));

    const withEffect = ["/by-browser", "/by-module", "/by-production", "/fallback"];
    expect(named(effects)).toEqual(withEffect);
    expect(effects.filter((message) => !message.includes("dist/mark.js"))).toEqual([]);
    // "" is the root entry.
    expect(named(unlisted)).toEqual(["", ...withEffect, "/module"].sort());
  });
});
