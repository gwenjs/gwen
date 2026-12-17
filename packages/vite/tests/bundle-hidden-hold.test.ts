/**
 * Production builds of the fixture `app-light` through `gwen()`, with the default features and
 * with `features: { hiddenHold: false }`. Run with `pnpm --filter @gwenjs/vite test:bundle`. It
 * reads the built `dist` of the `@gwenjs/*` packages and the WASM artifacts.
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { build } from "./isolated-server.js";
import { gwen } from "../src/index.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = path.join(repoRoot, "packages/vite/tests/fixtures/app-light");

/** The event name `holdWhenHidden` listens to. A minifier keeps a string literal. */
const HOLD_MARKER = "visibilitychange";

interface Built {
  text: string;
  gzipBytes: number;
}

async function buildWith(hiddenHold: boolean | undefined): Promise<Built> {
  const result = await build({
    root: fixture,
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

const builds = {
  on: buildWith(undefined),
  off: buildWith(false),
};

describe("hidden hold bundle", () => {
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
