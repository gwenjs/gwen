/**
 * `gwen({ debug })` is how a harness starts a project with `engine.debug` on without editing its
 * `gwen.config.ts`. The entry module that `vite dev` serves carries the result: the inlined engine
 * config and the `logger` of the JSON config.
 */

import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gwen, type GwenPluginOptions } from "../src/index.js";
import { createServer, withoutPrebundle } from "./isolated-server.js";

const packages = fileURLToPath(new URL("../../", import.meta.url));

/** The entry module a dev server serves for a project whose `gwen.config.ts` is `configSource`. */
async function entryFor(configSource: string, options: GwenPluginOptions): Promise<string> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-debug-option-")));
  try {
    writeFileSync(join(root, "package.json"), '{ "name": "debug-option", "type": "module" }\n');
    writeFileSync(join(root, "gwen.config.ts"), configSource);
    mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
    for (const name of ["app", "core", "kit", "renderer-core", "schema"]) {
      symlinkSync(join(packages, name), join(root, "node_modules", "@gwenjs", name), "dir");
    }
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [...gwen(options), withoutPrebundle()],
      server: { middlewareMode: true, hmr: false, watch: null },
    });
    try {
      return (await server.transformRequest("/@gwenjs/gwen-entry"))?.code ?? "";
    } finally {
      await server.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Value at `path` of a parsed JSON value, `undefined` when a step is missing. */
function read(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (!isRecord(current) || !(key in current)) return undefined;
    current = current[key];
  }
  return current;
}

/** The JSON value the first group of `pattern` captures in the entry. */
function captured(code: string, pattern: RegExp): unknown {
  const text = pattern.exec(code)?.[1];
  if (text === undefined) throw new Error(`the entry has no ${pattern}`);
  return JSON.parse(text);
}

/** `engine.debug` and `logger.minLevel` the browser gets from one entry. */
function debugOf(code: string): { debug: unknown; minLevel: unknown } {
  const resolved = captured(code, /const __gwenResolved = (\{.*\});/);
  const config = JSON.parse(String(captured(code, /const __gwenConfig = JSON\.parse\((".*")\);/)));
  return { debug: read(resolved, "engine", "debug"), minLevel: read(config, "logger", "minLevel") };
}

const DEBUG_ON = "export default { engine: { debug: true } };\n";
const EMPTY = "export default {};\n";

describe("gwen({ debug })", () => {
  it("gwen({ debug: true }) sets engine.debug and the debug log level in the entry config", async () => {
    const entry = debugOf(await entryFor(EMPTY, { debug: true }));
    expect(entry).toEqual({ debug: true, minLevel: "debug" });
  }, 60_000);

  it("gwen({ debug: false }) replaces engine.debug true, an omitted debug keeps it, an explicit log level stays", async () => {
    expect(debugOf(await entryFor(DEBUG_ON, { debug: false }))).toEqual({
      debug: false,
      minLevel: "warn",
    });
    expect(debugOf(await entryFor(DEBUG_ON, {}))).toEqual({ debug: true, minLevel: "debug" });
    expect(debugOf(await entryFor(EMPTY, {}))).toEqual({ debug: false, minLevel: "warn" });
    const explicit = 'export default { logger: { minLevel: "error" } };\n';
    expect(debugOf(await entryFor(explicit, { debug: true }))).toEqual({
      debug: true,
      minLevel: "error",
    });
  }, 60_000);
});
