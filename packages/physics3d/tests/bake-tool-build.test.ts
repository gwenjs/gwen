/** The library build of this package, on a copy that has no bake tool or half of one. */

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";

const pkg = fileURLToPath(new URL("../", import.meta.url));
const repo = join(pkg, "..", "..");
const TIMEOUT = 120_000;

let copy = "";
afterEach(() => {
  rmSync(copy, { recursive: true, force: true });
});

/** A copy of what the build reads, with only the `tool` files in its `build-tools/`. */
function packageWith(tool: readonly string[]): string {
  copy = realpathSync(mkdtempSync(join(tmpdir(), "gwen-physics3d-lib-build-")));
  const target = join(copy, "packages", "physics3d");
  mkdirSync(join(copy, "packages", "vite"), { recursive: true });
  mkdirSync(join(copy, "scripts"));
  cpSync(join(repo, "tsconfig.base.json"), join(copy, "tsconfig.base.json"));
  for (const script of ["lib-dev-guard.ts", "lib-error-codes.ts"]) {
    cpSync(join(repo, "scripts", script), join(copy, "scripts", script));
  }
  // `lib-error-codes.ts` imports `typescript`, which resolves from the root.
  symlinkSync(join(repo, "node_modules"), join(copy, "node_modules"), "dir");
  for (const entry of ["package.json", "vite.config.ts", "tsconfig.json", "src", "wasm"]) {
    cpSync(join(pkg, entry), join(target, entry), { recursive: true });
  }
  cpSync(join(repo, "packages", "vite", "package.json"), join(copy, "packages/vite/package.json"));
  for (const name of ["physics3d", "vite"]) {
    const modules = join(repo, "packages", name, "node_modules");
    symlinkSync(modules, join(copy, "packages", name, "node_modules"), "dir");
  }
  for (const file of tool) {
    mkdirSync(join(target, "build-tools"), { recursive: true });
    writeFileSync(join(target, "build-tools", file), "");
  }
  return target;
}

/** `vite build` of the copy: whether it failed, what it printed, whether it wrote the module. */
function libraryBuild(root: string): { failed: boolean; output: string; module: boolean } {
  const vite = join(pkg, "node_modules", "vite", "bin", "vite.js");
  const run = spawnSync(process.execPath, [vite, "build"], {
    cwd: root,
    env: { ...process.env, NODE_ENV: "production" },
    encoding: "utf8",
  });
  return {
    failed: run.status !== 0,
    output: `${run.stdout}${run.stderr}`,
    module: existsSync(join(root, "dist", "module.js")),
  };
}

it(
  "a build without build-tools writes no module",
  () => {
    const built = libraryBuild(packageWith([]));
    expect(built.output).toContain("scripts/build-wasm-tools.sh");
    expect(built).toMatchObject({ failed: true, module: false });
  },
  TIMEOUT,
);

it(
  "a build with half a tool writes no module",
  () => {
    for (const only of ["gwen_core.js", "gwen_core_bg.wasm"]) {
      const built = libraryBuild(packageWith([only]));
      expect(built, only).toMatchObject({ failed: true, module: false });
      expect(built.output, only).toContain("scripts/build-wasm-tools.sh");
      rmSync(copy, { recursive: true, force: true });
    }
  },
  TIMEOUT,
);
