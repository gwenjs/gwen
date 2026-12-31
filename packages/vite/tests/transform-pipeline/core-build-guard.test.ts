/**
 * The variant guard reads the core build of a package from its `./module` entry
 * (`meta.coreBuild.id`), on demand, from `<root>/node_modules`. No table of names.
 *
 * Rule of the second case ("is not in modules and brought by no module"): it applies to every package whose
 * declared build is not `light`. A package that declares `light` needs nothing.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as appResolve from "@gwenjs/app/resolve";
import { expect, it } from "vitest";
import {
  createVariantGuard,
  type VariantGuardOptions,
} from "../../src/transforms/variant-guard.js";
import { applyTransform, openPipeline, runPipeline, writeBuildPackage } from "./helpers.js";

const CODE = "VITE:VARIANT_REQUIRED";

async function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gwen-core-build-guard-")));
  try {
    await run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function guardOf(root: string, config: Pick<VariantGuardOptions, "variant" | "declaredModules">) {
  return createVariantGuard({ root, ...config });
}

function run(
  root: string,
  source: string,
  config: Pick<VariantGuardOptions, "variant" | "declaredModules">,
) {
  const id = join(root, "src", "a.ts");
  return runPipeline(source, { id, root, units: [guardOf(root, config)] });
}

function rootCause(error: unknown): unknown {
  if (
    typeof error === "object" &&
    error !== null &&
    "cause" in error &&
    error.cause !== undefined
  ) {
    return rootCause(error.cause);
  }
  return error;
}

function messageOf(error: unknown): unknown {
  return typeof error === "object" && error !== null && "message" in error
    ? error.message
    : undefined;
}

const light = { variant: "light", declaredModules: [] } as const;

it("a declaring package raises and the others pass", async () => {
  await withRoot(async (root) => {
    writeBuildPackage(root, "@fix/needs-3d", { coreBuild: "physics3d" });
    writeBuildPackage(root, "@fix/entryless", { moduleEntry: false });
    writeBuildPackage(root, "@fix/plain");
    writeBuildPackage(root, "plain-bare");
    writeBuildPackage(root, "bare-3d", { coreBuild: "physics3d" });
    writeBuildPackage(root, "@fix/light", { coreBuild: "light" });
    const passing = [
      'import { marker as a } from "@fix/absent";',
      'import { marker as b } from "absent-bare/sub";',
      'import { marker as c } from "@fix/entryless";',
      'import { marker as d } from "@fix/plain/sub";',
      'import { marker as e } from "plain-bare";',
      'import { marker as f } from "@fix/light";',
      'import { marker as g } from "./local";',
      'import { marker as h } from "/abs/file";',
      'import { marker as i } from "node:fs";',
      'import { marker as j } from "virtual:thing";',
      'import { marker as k } from "\0virtual";',
      'import type { marker as l } from "@fix/needs-3d";',
      "export const all = [a, b, c, d, e, f, g, h, i, j, k];",
    ];
    await expect(run(root, `${passing.join("\n")}\n`, light)).resolves.toBeNull();
    const offender = 'import { marker } from "@fix/needs-3d";';
    const line = passing.length + 1;
    const message = 'which needs the "physics3d" variant; the build is "light".';
    await expect(run(root, `${passing.join("\n")}\n${offender}\n`, light)).rejects.toMatchObject({
      code: CODE,
      loc: { line },
      message: expect.stringContaining(message),
    });
    // A subpath of the package needs the same build.
    const sub = 'import { marker } from "@fix/needs-3d/sub";';
    await expect(run(root, `${sub}\n`, light)).rejects.toMatchObject({
      code: CODE,
      message: expect.stringContaining(message),
    });
    // An unscoped package: `p/sub` is read as `p`.
    const bareSub = 'import { marker } from "bare-3d/sub";';
    await expect(run(root, `${bareSub}\n`, light)).rejects.toMatchObject({
      code: CODE,
      message: expect.stringContaining(message),
    });
    // Declared build equals the variant, package in modules: passes.
    await expect(
      run(root, `${offender}\n`, {
        variant: "physics3d",
        declaredModules: ["@fix/needs-3d"],
      }),
    ).resolves.toBeNull();
    // Declared build equals the variant, package not in modules: raises the second case.
    await expect(
      run(root, `${offender}\n`, { variant: "physics3d", declaredModules: [] }),
    ).rejects.toMatchObject({
      code: CODE,
      message: expect.stringContaining(
        '"@fix/needs-3d" is not in modules and brought by no module',
      ),
    });
  });
});

it("an entry that throws propagates", async () => {
  await withRoot(async (root) => {
    writeBuildPackage(root, "@fix/broken", { throws: "entry exploded" });
    const source = 'import { marker } from "@fix/broken";\n';
    const failure: unknown = await run(root, source, light).then(
      () => undefined,
      (error: unknown) => error,
    );
    // The pipeline lets the error of the package through; the entry's own stays as the root cause.
    expect(failure).toMatchObject({ code: "APP:MODULE_LOAD_FAILED" });
    expect(messageOf(rootCause(failure))).toBe("entry exploded");
  });
});

it("two guards use their own root", async () => {
  await withRoot(async (first) => {
    await withRoot(async (second) => {
      writeBuildPackage(first, "@fix/pkg", { coreBuild: "physics3d" });
      writeBuildPackage(second, "@fix/pkg", { coreBuild: "physics2d" });
      const source = 'import { marker } from "@fix/pkg";\n';
      await expect(run(first, source, light)).rejects.toMatchObject({
        code: CODE,
        message: expect.stringContaining('needs the "physics3d" variant'),
      });
      await expect(run(second, source, light)).rejects.toMatchObject({
        code: CODE,
        message: expect.stringContaining('needs the "physics2d" variant'),
      });
    });
  });
});

it("a second import hits the cache", async () => {
  await withRoot(async (root) => {
    writeBuildPackage(root, "@fix/cached", { coreBuild: "physics3d" });
    const plugin = await openPipeline({ root, units: [guardOf(root, light)] });
    const source = 'import { marker } from "@fix/cached";\n';
    const id = join(root, "src", "a.ts");
    await expect(applyTransform(plugin, source, id)).rejects.toMatchObject({ code: CODE });
    rmSync(join(root, "node_modules", "@fix", "cached"), { recursive: true, force: true });
    await expect(applyTransform(plugin, source, id)).rejects.toMatchObject({
      code: CODE,
      message: expect.stringContaining('needs the "physics3d" variant'),
    });
  });
});

const child = fileURLToPath(new URL("./fixtures/core-build-child.ts", import.meta.url));

declare const __GWEN_DEV__: boolean;

it("a package with no ./module export passes when the app source has no dev define", async () => {
  // The dev server loads `@gwenjs/app` from source in some setups: `__GWEN_DEV__` is then absent.
  // A child process loads both from source with no define, so this process keeps its own flag.
  const had = Object.hasOwn(globalThis, "__GWEN_DEV__");
  const flag = __GWEN_DEV__;
  await withRoot(async (root) => {
    writeBuildPackage(root, "@fix/entryless", { moduleEntry: false });
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST")),
    );
    const run = spawnSync(process.execPath, [child, root, "@fix/entryless"], {
      encoding: "utf8",
      timeout: 25_000,
      env,
    });
    expect([run.status, run.stdout], run.stderr).toEqual([
      0,
      `${JSON.stringify({ build: null, dev: "undefined" })}\n`,
    ]);
  });
  expect(Object.hasOwn(globalThis, "__GWEN_DEV__")).toBe(had);
  expect(__GWEN_DEV__).toBe(flag);
}, 30_000);

it("a ./module export with no import or default entry is read with the app code", async () => {
  await withRoot(async (root) => {
    const dir = join(root, "node_modules", "@fix", "cjs-only");
    mkdirSync(dir, { recursive: true });
    const exports = { ".": "./index.js", "./module": { require: "./index.cjs" } };
    writeFileSync(join(dir, "package.json"), JSON.stringify({ exports }));
    const thrown: unknown = (() => {
      try {
        appResolve.resolveModuleEntry(root, "@fix/cjs-only");
        return undefined;
      } catch (error) {
        return error;
      }
    })();
    const code =
      typeof thrown === "object" && thrown !== null && "code" in thrown ? thrown.code : undefined;
    expect(code).toBe(appResolve.AppErrorCodes.MODULE_ENTRY_MISSING);
    const source = 'import { marker } from "@fix/cjs-only";\n';
    await expect(run(root, source, light)).resolves.toBeNull();
  });
});
