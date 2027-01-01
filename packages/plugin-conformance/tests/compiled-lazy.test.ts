/**
 * The check `compiled` loads `@gwenjs/vite` only when a built file needs its rule, and says how to
 * add it when it cannot.
 */
import { checkPluginPackage } from "@gwenjs/plugin-conformance";
import { build } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureOpener, SLOW_TEST_MS, writeDeep, writeSource } from "./helpers/fixture.js";

/** A URL, not a specifier: a missing loader is a failed assertion, not a failed import. */
const LOADER = new URL("../src/check-compiled-load.ts", import.meta.url).href;

/** A spy on the one place that imports `@gwenjs/vite`. `undefined` while there is none. */
async function watchLoader() {
  const loaded: typeof import("../src/check-compiled-load.js") | undefined = await import(
    /* @vite-ignore */ LOADER
  ).catch(() => undefined);
  return loaded === undefined ? undefined : vi.spyOn(loaded, "loadCompiler");
}

const openFixture = fixtureOpener();

afterEach(() => vi.restoreAllMocks());

/** The built findings of `compiled` in the report of the plugin in `root`. */
async function compiledOf(root: string) {
  const report = await checkPluginPackage({ root, profile: "plugin" });
  return {
    checks: report.checks,
    findings: report.findings.filter((found) => found.code === "CONFORMANCE:NOT_COMPILED"),
  };
}

describe("the check compiled", { timeout: SLOW_TEST_MS }, () => {
  it("does not load vite", async () => {
    const loader = await watchLoader();
    const { root } = await openFixture();
    await writeSource(
      root,
      "src/index.ts",
      `import { defineComponent, Types } from "@gwenjs/core";
export const Height = defineComponent({ name: "height", schema: { y: Types.f32 } });
`,
    );
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      server: { host: "127.0.0.1" },
      build: {
        emptyOutDir: false,
        minify: false,
        lib: { entry: { index: "src/index.ts", module: "src/module.ts" }, formats: ["es"] },
        rollupOptions: { external: /^@gwenjs\// },
      },
    });

    const checked = await compiledOf(root);

    expect(checked.checks).toContain("compiled");
    expect(checked.findings).toEqual([]);
    expect(loader, "the loader").toBeDefined();
    expect(loader).not.toHaveBeenCalled();
  });

  it("reports no vite", async () => {
    const loader = await watchLoader();
    const { root } = await openFixture();
    await writeDeep(
      root,
      "dist/index.js",
      `import { defineSystem } from "@gwenjs/core/system";
var Falling = defineSystem(() => {});
export { Falling };
`,
    );
    const absent = [
      () => Promise.reject(new Error("Cannot find package '@gwenjs/vite'")),
      // A version from before the rule.
      () => Promise.resolve({}),
    ];

    for (const load of absent) {
      loader?.mockImplementation(load);

      const checked = await compiledOf(root);

      expect(checked.checks).toContain("compiled");
      expect(checked.findings).toHaveLength(1);
      expect(checked.findings[0]?.hint).toContain("pnpm add -D @gwenjs/vite");
    }
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
