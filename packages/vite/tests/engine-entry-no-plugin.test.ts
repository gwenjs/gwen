/**
 * Without the GWEN plugin nothing resolves `#gwen/system`: the build rejects naming the id.
 * With the alias list `@gwenjs/vite` exports, the same project builds. The fixture source is the
 * one of `engine-entry-resolution.test.ts`, copied into a temp project removed in `finally`.
 */

import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as entry from "../src/index.js";
import { build } from "./isolated-server.js";
import { fnOf } from "./namespace-fn.js";

const PLUGIN = "gwen-engine-entry-plugin";
const fixture = fileURLToPath(new URL("./fixtures/engine-entry/", import.meta.url));
const coreDir = fileURLToPath(new URL("../../core", import.meta.url));

function openProject(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-engine-entry-no-plugin-")));
  cpSync(join(fixture, "project"), root, { recursive: true });
  cpSync(join(fixture, "plugin"), join(root, "node_modules", PLUGIN), { recursive: true });
  mkdirSync(join(root, "node_modules", "@gwenjs"), { recursive: true });
  symlinkSync(coreDir, join(root, "node_modules", "@gwenjs", "core"), "dir");
  return root;
}

function libBuild(root: string, alias: unknown) {
  return build({
    root,
    configFile: false,
    logLevel: "silent",
    resolve: { alias: Array.isArray(alias) ? alias : [] },
    build: {
      outDir: join(root, "dist"),
      emptyOutDir: true,
      minify: false,
      lib: { entry: "src/main.ts", formats: ["es"], fileName: () => "main.js" },
      rollupOptions: { external: [/^@gwenjs\/core(\/|$)/] },
    },
  });
}

describe("engine entry without the GWEN plugin", () => {
  it("build without the GWEN plugin rejects naming #gwen/system", async () => {
    const root = openProject();
    try {
      const failure: unknown = await libBuild(root, []).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failure, "the build rejects").toBeInstanceOf(Error);
      expect(String(Reflect.get(Object(failure), "message"))).toContain("#gwen/system");

      const engineEntryAliases = fnOf(entry, "engineEntryAliases");
      await libBuild(root, engineEntryAliases());
      const code = readFileSync(join(root, "dist", "main.js"), "utf8");
      expect(code.includes("#gwen/")).toBe(false);
      expect(code).toContain('"@gwenjs/core/system"');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
