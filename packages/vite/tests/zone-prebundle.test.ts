/** `gwen()` pre-bundles the zone and store entries with the scene entry: one module graph, one scope class. */
import fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { expect, it } from "vitest";
import { gwen } from "../src/index";
import { resolveConfig } from "./isolated-server.js";

it("optimizeDeps.include holds the zone and store entries", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-vite-zone-prebundle-")));
  try {
    fs.writeFileSync(path.join(root, "gwen.config.ts"), "export default { modules: [] };\n");
    const config = await resolveConfig(
      { root, configFile: false, logLevel: "silent", plugins: gwen() },
      "serve",
    );
    const include = config.optimizeDeps.include ?? [];
    expect(include.filter((entry) => /core\/(zone|store)$/.test(entry))).toEqual([
      "@gwenjs/core/zone",
      "@gwenjs/core/store",
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
