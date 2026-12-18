/**
 * Production builds of the fixture `scene-lean` with the flag `__GWEN_SCENE_NAV__` on and off.
 * Run with `pnpm --filter @gwenjs/vite test:bundle`. It reads the built `dist` of `@gwenjs/core`.
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { build } from "./isolated-server.js";
import { gwen } from "../src/index.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = path.join(repoRoot, "packages/vite/tests/fixtures/scene-lean");
const bootstrapDist = path.join(repoRoot, "packages/core/dist/bootstrap.js");

const NAVIGATOR_MARKERS = ["superseded", "threw after a rollback", "Known scenes:"] as const;

const TRAP_MARKERS = [
  "was awaited inside onEnter or onExit",
  "frames behind an onEnter or onExit that has not ended",
] as const;

const HOT_MARKERS = ["a scene:stack handler threw after a hot swap"] as const;

async function buildWith(flag: boolean, dev = false): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias: { "@gwenjs/core/bootstrap": bootstrapDist } },
    define: { __GWEN_DEV__: String(dev), __GWEN_SCENE_NAV__: String(flag) },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(fixture, "src/main.ts"), formats: ["es"], fileName: "out" },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
}

describe("scene lean bundle", () => {
  it("a build with the flag off holds no navigator marker", async () => {
    const off = await buildWith(false);
    const on = await buildWith(true);

    const found = (text: string): string[] => NAVIGATOR_MARKERS.filter((m) => text.includes(m));
    expect({ off: found(off), on: found(on) }).toEqual({ off: [], on: [...NAVIGATOR_MARKERS] });
  });

  it("prod build has no trap text, dev build has it", async () => {
    const prod = await buildWith(true);
    const dev = await buildWith(true, true);

    const found = (text: string): string[] => TRAP_MARKERS.filter((m) => text.includes(m));
    expect({ prod: found(prod), dev: found(dev) }).toEqual({ prod: [], dev: [...TRAP_MARKERS] });
  });
});

describe("scene hot swap bundle", () => {
  it("prod build holds no scene-hot marker, dev build holds it", async () => {
    const prod = await buildWith(true);
    const dev = await buildWith(true, true);

    const found = (text: string): string[] => HOT_MARKERS.filter((m) => text.includes(m));
    expect({ prod: found(prod), dev: found(dev) }).toEqual({ prod: [], dev: [...HOT_MARKERS] });
  });
});

/** The event name `holdWhenHidden` listens to. A minifier keeps a string literal. */
const HOLD_MARKER = "visibilitychange";
const lightApp = path.join(repoRoot, "packages/vite/tests/fixtures/app-light");

interface Built {
  text: string;
  gzipBytes: number;
}

/** A production build of `app-light` through `gwen()`. `undefined` keeps the default features. */
async function buildLight(hiddenHold: boolean | undefined): Promise<Built> {
  const result = await build({
    root: lightApp,
    configFile: false,
    plugins: gwen(hiddenHold === undefined ? {} : { features: { hiddenHold } }),
    logLevel: "silent",
    mode: "production",
    build: { write: false, minify: true },
  });
  const chunks = (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []));
  return {
    text: chunks.join("\n"),
    gzipBytes: chunks.reduce((sum, code) => sum + gzipSync(code, { level: 9 }).length, 0),
  };
}

describe("hidden hold bundle", () => {
  const builds = { on: buildLight(undefined), off: buildLight(false) };

  it("the default build holds the hold module and hiddenHold false leaves it out", async () => {
    const on = await builds.on;
    const off = await builds.off;
    expect({ on: on.text.includes(HOLD_MARKER), off: off.text.includes(HOLD_MARKER) }).toEqual({
      on: true,
      off: false,
    });
  });

  it("the build with hiddenHold false has a lower JS gzip", async () => {
    const on = await builds.on;
    const off = await builds.off;
    expect(off.gzipBytes).toBeLessThan(on.gzipBytes);
  });
});
