/**
 * `optimizeDeps.exclude` of `gwen()` holds the factory paths of the resolved core build only.
 * The build comes from the module declarations (`meta.coreBuild.id`), never from a name table.
 */

import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConfigEnv, Plugin } from "vite";
import { expect, it } from "vitest";
import { gwen } from "../../src/index.js";
import { writeBuildPackage } from "./helpers.js";

const serveEnv: ConfigEnv = { command: "serve", mode: "development" };

interface ConfigHook {
  (this: void, config: { root: string }, env: ConfigEnv): Promise<unknown>;
}

function isConfigHook(value: unknown): value is ConfigHook {
  return typeof value === "function";
}

/** `optimizeDeps.exclude` that the `config` hook of `gwen()` returns for `root`. */
async function excludeOf(root: string): Promise<unknown> {
  const owned: readonly Plugin[] = gwen();
  const main = owned.find((plugin) => plugin.name === "gwen");
  if (main === undefined) throw new Error("gwen() has no main plugin");
  const hook: unknown = main.config;
  if (!isConfigHook(hook)) throw new Error("config hook missing");
  const config = await hook({ root }, serveEnv);
  if (typeof config !== "object" || config === null || !("optimizeDeps" in config)) {
    return undefined;
  }
  const deps = config.optimizeDeps;
  return typeof deps === "object" && deps !== null && "exclude" in deps ? deps.exclude : undefined;
}

async function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-core-build-prebundle-")));
  try {
    await run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it("physics2d declared leaves its two paths", async () => {
  await withRoot(async (root) => {
    writeFileSync(
      join(root, "gwen.config.ts"),
      'import body from "@fix/body/module";\nexport default { modules: [body] };\n',
    );
    writeBuildPackage(root, "@fix/body", { coreBuild: "physics2d", callable: true });
    expect(await excludeOf(root)).toEqual([
      "@gwenjs/core/wasm/physics2d/factory",
      "@gwenjs/core/wasm/physics2d-dev/factory",
    ]);
  });
});

it("no declaration leaves the two light paths", async () => {
  await withRoot(async (root) => {
    writeFileSync(
      join(root, "gwen.config.ts"),
      'import plain from "@fix/plain/module";\nexport default { modules: [plain] };\n',
    );
    writeBuildPackage(root, "@fix/plain", { callable: true });
    expect(await excludeOf(root)).toEqual([
      "@gwenjs/core/wasm/light/factory",
      "@gwenjs/core/wasm/light-dev/factory",
    ]);
  });
});
