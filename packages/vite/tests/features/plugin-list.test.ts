// gwen() returns gwen:features, and its `features` option reaches it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { gwen, type GwenPluginOptions } from "../../src/index.js";
import { createServer, withoutPrebundle } from "../isolated-server.js";

let root = "";
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-features-list-"));
  fs.writeFileSync(path.join(root, "gwen.config.ts"), "export default { modules: [] };\n");
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("gwen() and the features plugin", () => {
  it("gwen() returns gwen:features and accepts the features option", async () => {
    // `features` is a key of the options: this line fails the typecheck without it.
    const options: GwenPluginOptions = { features: { hiddenHold: false } };
    const plugins = gwen(options);
    const features = plugins.filter((plugin) => plugin.name === "gwen:features");
    expect(features.map((plugin) => plugin.enforce)).toEqual(["pre"]);
    // The option reaches the plugin: a dev server defines the flag it fixes.
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [...plugins, withoutPrebundle()],
      server: { port: 0 },
    });
    try {
      expect(server.config.define?.["__GWEN_HIDDEN_HOLD__"]).toBe("false");
    } finally {
      await server.close();
    }
  });
});
