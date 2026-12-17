// gwen:features — real dev server. Only what the option fixes is defined.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, withoutPrebundle } from "../isolated-server.js";
import type { FeaturesOption } from "../../src/features/flags.js";
import { ENGINE_FEATURES } from "../../src/features/names.js";
import { gwenFeaturesPlugin } from "../../src/plugins/features.js";

let root = "";
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-features-dev-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

/** The engine flags that `config.define` holds on a dev server with this option. */
async function definedWith(option: FeaturesOption): Promise<Record<string, string>> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [gwenFeaturesPlugin(() => option), withoutPrebundle()],
    server: { port: 0 },
  });
  try {
    const defined: Record<string, string> = {};
    for (const entry of ENGINE_FEATURES) {
      const value: unknown = server.config.define?.[entry.flag];
      if (typeof value === "string") defined[entry.flag] = value;
    }
    return defined;
  } finally {
    await server.close();
  }
}

describe("gwen:features — dev server", () => {
  it("dev: only what the option fixes is defined", async () => {
    expect(ENGINE_FEATURES).toHaveLength(8);
    expect(await definedWith({})).toEqual({});
    expect(await definedWith({ hiddenHold: false })).toEqual({ __GWEN_HIDDEN_HOLD__: "false" });
  });
});
