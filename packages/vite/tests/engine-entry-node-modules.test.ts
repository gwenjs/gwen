/**
 * `#gwen/core` in a dependency of `node_modules`, built with `gwenVitePlugin()` alone (no `gwen()`).
 * The fixture holds source folders only (`node_modules` is git-ignored). Each test COPIES them
 * into a temp project, builds, and removes the project in `finally`.
 */

import { cpSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gwenVitePlugin } from "../src/plugins/index.js";
import { build } from "./isolated-server.js";

const fixture = fileURLToPath(new URL("./fixtures/engine-entry-node-modules/", import.meta.url));
const DEP = "engine-entry-node-modules-dep";

/** A temp project: root `@gwenjs/core` (M1), the dependency, and a core (M2) nested in the dependency. */
function openProject(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-engine-entry-nm-")));
  cpSync(join(fixture, "project"), root, { recursive: true });
  const modules = join(root, "node_modules");
  cpSync(join(fixture, "core-root"), join(modules, "@gwenjs", "core"), { recursive: true });
  cpSync(join(fixture, "dep"), join(modules, DEP), { recursive: true });
  cpSync(join(fixture, "core-nested"), join(modules, DEP, "node_modules", "@gwenjs", "core"), {
    recursive: true,
  });
  return root;
}

async function buildOutput(root: string): Promise<string> {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    await build({
      configFile: false,
      root,
      mode: "production",
      logLevel: "silent",
      plugins: [gwenVitePlugin()],
      build: {
        outDir: "dist",
        emptyOutDir: true,
        minify: false,
        rollupOptions: {
          input: join(root, "src", "main.ts"),
          output: { entryFileNames: "main.js", format: "es" },
        },
      },
    });
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
  return readdirSync(join(root, "dist"))
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(join(root, "dist", file), "utf8"))
    .join("\n");
}

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

describe("engine entry in a node_modules dependency, gwenVitePlugin alone", () => {
  it("gwenVitePlugin production build resolves #gwen/core from a node_modules dependency", async () => {
    const root = openProject();
    try {
      const output = await buildOutput(root);
      expect(output).not.toContain("#gwen/");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("the project core wins over the core nested in the dependency", async () => {
    const root = openProject();
    try {
      const output = await buildOutput(root);
      expect(occurrences(output, '"M1"')).toBe(1);
      expect(occurrences(output, '"M2"')).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
