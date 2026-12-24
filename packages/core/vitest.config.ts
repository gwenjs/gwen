import { defaultExclude, defineConfig } from "vitest/config";
import { gwenSourceAliases } from "../../vitest.aliases.ts";

const alias = gwenSourceAliases();

const shared = {
  globals: true,
  environment: "node" as const,
  // `exclude` replaces Vitest defaults. Keep node_modules, .git, and dist.
  // `bench/**` is relative to the package root. The gates run with `bench/gates.config.ts`.
  // measure.test.ts needs --expose-gc. Only vitest.alloc.config.ts sets that flag.
  exclude: [
    ...defaultExclude,
    "**/dist/**",
    "tests/integration-wasm/**",
    "bench/**",
    "tests/alloc-gate/measure.test.ts",
    // Playwright files (`*.pw.ts`). `pnpm test` must not collect them.
    "tests/browser/**",
  ],
};

export default defineConfig({
  resolve: {
    alias,
  },
  test: {
    projects: [
      {
        resolve: { alias },
        define: { __GWEN_DEV__: "true" },
        test: {
          name: "dev",
          ...shared,
          typecheck: {
            enabled: true,
            include: ["tests/types/**/*.test-d.ts"],
            tsconfig: "tsconfig.test.json",
          },
        },
      },
      {
        resolve: { alias },
        define: { __GWEN_DEV__: "false" },
        test: { name: "prod", ...shared },
      },
    ],
  },
  // @ts-expect-error -- `benchmark` is a valid top-level Vitest config key but
  // some vitest/config typings omit it from the InlineConfig overload.
  benchmark: {
    include: ["bench/**/*.bench.ts"],
  },
});
