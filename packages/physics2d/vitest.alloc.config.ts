import { defineConfig } from "vitest/config";

import { gwenSourceAliases } from "../../vitest.aliases";

// Flags of packages/core/vitest.alloc.config.ts: gc exposed, a 64 MB semi space.
export default defineConfig({
  define: { __GWEN_DEV__: "true" },
  resolve: { alias: gwenSourceAliases() },
  test: {
    globals: true,
    environment: "node",
    include: ["bench/alloc/**/*.gate.ts"],
    pool: "forks",
    fileParallelism: false,
    execArgv: ["--expose-gc", "--max-semi-space-size=64"],
    testTimeout: 300_000,
  },
});
