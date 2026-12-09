import { defaultExclude, defineConfig } from "vitest/config";

import { gwenSourceAliases } from "../../vitest.aliases.ts";

// Same settings as packages/core/vitest.wasm.config.ts: the tests run the TypeScript source,
// so every plugin and the engine share one `getWasmBridge` module.
const alias = gwenSourceAliases();

const shared = {
  globals: true,
  environment: "node" as const,
  include: ["tests/integration-wasm/**/*.test.ts"],
  // `exclude` replaces Vitest defaults. gc tests need `--expose-gc`.
  exclude: [...defaultExclude, "tests/integration-wasm/gc/**"],
};

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        resolve: { alias },
        define: { __GWEN_DEV__: "true" },
        test: { name: "dev", ...shared },
      },
      {
        resolve: { alias },
        define: { __GWEN_DEV__: "false" },
        test: { name: "prod", ...shared },
      },
      {
        resolve: { alias },
        define: { __GWEN_DEV__: "true" },
        test: {
          name: "gc",
          globals: true,
          environment: "node",
          include: ["tests/integration-wasm/gc/**/*.test.ts"],
          pool: "forks",
          execArgv: ["--expose-gc"],
        },
      },
    ],
  },
});
