// gwen() — `engine.debug` of a real `gwen.config.ts` gives the build the full list of notes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import type { GwenPluginOptions } from "../../src/types.js";
import { build } from "../isolated-server.js";
import { KIT_MODULE_IMPORT } from "../kit-module-url.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

/** A game whose one doubt is in an installed package. The config loader keeps the first read. */
function project(engine: string): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gwen-notes-gwen-")));
  roots.push(root);
  const write = (rel: string, code: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), code);
  };
  write("package.json", `{ "name": "game", "type": "module" }`);
  write(
    "gwen.config.ts",
    `import beacon from "@acme/beacon/module";\nexport default { modules: [beacon], ${engine} };\n`,
  );
  const pkg = { name: "@acme/beacon", type: "module", exports: { "./module": "./module.mjs" } };
  write("node_modules/@acme/beacon/package.json", JSON.stringify(pkg));
  write(
    "node_modules/@acme/beacon/module.mjs",
    `${KIT_MODULE_IMPORT}export default defineGwenModule({ meta: { name: "@acme/beacon" }, setup() {}, features: [{ name: "beacon", flag: "__GWEN_BEACON__", uses: [{ call: "makeLamp", from: "@acme/beacon", option: "lit" }] }] });\n`,
  );
  write("node_modules/tool-kit/package.json", `{ "name": "tool-kit", "type": "module" }`);
  write("node_modules/tool-kit/index.js", `export const lamp = (options) => makeLamp(options);\n`);
  write("main.js", `export { lamp } from "tool-kit";\n`);
  return root;
}

/** The notes of `beacon` in a production build with `gwen()`. */
async function notesOf(engine: string, options: GwenPluginOptions = {}): Promise<string[]> {
  const root = project(engine);
  const notes: string[] = [];
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [gwen({ root, ...options })],
    build: {
      write: false,
      rolldownOptions: {
        input: path.join(root, "main.js"),
        onLog(_level, log) {
          if (log.message.startsWith(`[gwen:features] "beacon"`)) notes.push(log.message);
        },
      },
    },
  });
  return notes;
}

describe("gwen() — the full list of notes", { timeout: 60_000 }, () => {
  it("gwen config debug", async () => {
    const full = [expect.stringContaining("node_modules/tool-kit/index.js:1 may have ")];
    expect({
      absent: await notesOf(""),
      config: await notesOf("engine: { debug: true }"),
      option: await notesOf("", { debug: true }),
    }).toEqual({ absent: [], config: full, option: full });
  });
});
