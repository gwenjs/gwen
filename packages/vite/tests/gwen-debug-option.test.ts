/**
 * `gwen({ debug })` is how a harness starts a project with `engine.debug` on without editing its
 * `gwen.config.ts`. The entry module that `vite dev` serves carries the result: the inlined engine
 * config and the `logger` of the JSON config.
 */

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInThisContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { gwen, type GwenPluginOptions } from "../src/index.js";

const ENTRY_ID = "\0/@gwenjs/gwen-entry";

/** The entry `vite dev` serves for a project whose `gwen.config.ts` is `configSource`. */
async function entryFor(configSource: string, options: GwenPluginOptions): Promise<string> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-vite-debug-option-")));
  try {
    writeFileSync(join(root, "package.json"), '{ "name": "debug-option", "type": "module" }\n');
    writeFileSync(join(root, "gwen.config.ts"), configSource);
    const plugin = gwen(options)[0];
    if (!plugin) throw new Error("gwen() returned no plugin");
    const { config, load } = plugin;
    if (typeof config !== "function" || typeof load !== "function") {
      throw new Error("the plugin has no config or load hook");
    }
    await Reflect.apply(config, plugin, [{ root }, { command: "serve", mode: "development" }]);
    const code: unknown = await Reflect.apply(load, plugin, [ENTRY_ID]);
    if (typeof code !== "string") throw new Error("the entry module was not generated");
    return code;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Value at `path` of a parsed value, `undefined` when a step is missing. */
function read(value: unknown, ...path: string[]): unknown {
  let current: unknown = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null) return undefined;
    current = Reflect.get(current, key);
  }
  return current;
}

/** `engine.debug` and `logger.minLevel` the browser gets from one entry. */
function debugOf(code: string): { debug: unknown; minLevel: unknown } {
  const lines = code.split("\n");
  const resolved = lines.find((line) => line.includes("const __gwenResolved = "));
  const config = lines.find((line) => line.startsWith("const __gwenConfig = "));
  if (resolved === undefined || config === undefined) throw new Error("no inlined config");
  const inlined: unknown = JSON.parse(
    resolved.slice(resolved.indexOf("= ") + 2).replace(/;\s*$/, ""),
  );
  const data = runInThisContext(`(() => { ${config}; return __gwenConfig; })()`);
  return { debug: read(inlined, "engine", "debug"), minLevel: read(data, "logger", "minLevel") };
}

const DEBUG_ON = "export default { engine: { debug: true } };\n";
const EMPTY = "export default {};\n";

describe("gwen({ debug })", () => {
  it("gwen({ debug: true }) sets engine.debug and the debug log level in the entry config", async () => {
    const entry = debugOf(await entryFor(EMPTY, { debug: true }));
    expect(entry).toEqual({ debug: true, minLevel: "debug" });
  }, 60_000);

  it("gwen({ debug: false }) replaces engine.debug true, an omitted debug keeps it, an explicit log level stays", async () => {
    const off = debugOf(await entryFor(DEBUG_ON, { debug: false }));
    expect(off).toEqual({ debug: false, minLevel: "warn" });

    const kept = debugOf(await entryFor(DEBUG_ON, {}));
    expect(kept).toEqual({ debug: true, minLevel: "debug" });
    const plain = debugOf(await entryFor(EMPTY, {}));
    expect(plain).toEqual({ debug: false, minLevel: "warn" });

    const explicit = debugOf(
      await entryFor('export default { logger: { minLevel: "error" } };\n', { debug: true }),
    );
    expect(explicit).toEqual({ debug: true, minLevel: "error" });
  }, 60_000);
});
