/**
 * A real production `vite build` of the light fixture and of a fixture that imports
 * `@gwenjs/core/zone`: the import is the build flag. Run with `pnpm --filter @gwenjs/vite
 * test:bundle` (vitest.bundle.config.ts): the default config excludes this file. It needs the built
 * `dist` of the `@gwenjs/*` packages and the WASM artifacts (`pnpm build:ts`, `pnpm build:wasm`).
 */

import fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { gwen } from "../src/index.js";
import { build } from "./isolated-server.js";

const fixtures = fileURLToPath(new URL("./fixtures/", import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-bundle-zone-"));

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

interface Built {
  /** The message of the build error, `undefined` when the build ended. */
  failure: string | undefined;
  /** Every `.js` file of the output, joined. */
  text: string;
}

async function buildText(fixture: string): Promise<Built> {
  const out = path.join(tmp, fixture);
  const failure = await build({
    root: path.join(fixtures, fixture),
    configFile: false,
    plugins: gwen(),
    logLevel: "silent",
    mode: "production",
    build: { outDir: out, emptyOutDir: true, minify: true },
  }).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  );
  const files = failure === undefined ? fs.readdirSync(out, { recursive: true }) : [];
  const text = files
    .map(String)
    .filter((file) => file.endsWith(".js"))
    .map((file) => fs.readFileSync(path.join(out, file), "utf8"))
    .join("\n");
  return { failure, text };
}

describe("bundle zone", () => {
  it("light build has no ZONE_ and a zone-import build holds ZONE_", async () => {
    const light = await buildText("app-light");
    const zone = await buildText("zone-app");
    expect(light.failure).toBeUndefined();
    // The light build is real: it holds the scene runtime.
    expect(light.text.length).toBeGreaterThan(1000);
    expect([light.text.includes("ZONE_"), light.text.includes("zone:status")]).toEqual([
      false,
      false,
    ]);
    expect(zone.failure).toBeUndefined();
    expect(zone.text.includes("ZONE_")).toBe(true);
  }, 120_000);
});
