import { defineConfig, type TestProjectInlineConfiguration } from "vitest/config";

import { gwenSourceAliases } from "../../vitest.aliases.ts";
import { PRODUCTION_MEASURES } from "./bench/alloc/engine-mode.ts";

// The run of both engines: one file at a time, so no gate measures beside another.
const run = {
  globals: true,
  environment: "node",
  pool: "forks",
  fileParallelism: false,
  execArgv: ["--expose-gc", "--max-semi-space-size=64"],
  // Twelve real-WASM paths, two entity counts. The default 5s timeout is too small.
  testTimeout: 300_000,
} satisfies TestProjectInlineConfiguration["test"];

const productionGates = PRODUCTION_MEASURES.filter((measure) => measure.endsWith(".gate.ts"));

// The golden imports `@gwenjs/core/system`, so the alloc run needs the same source aliases
// as vitest.wasm.config.ts (`@gwenjs/kit` dist may be unbuilt too).
export default defineConfig({
  test: {
    projects: [
      {
        define: { __GWEN_DEV__: "true" },
        resolve: { alias: gwenSourceAliases() },
        test: {
          name: "dev",
          ...run,
          include: ["bench/alloc/**/*.gate.ts", "tests/alloc-gate/measure.test.ts"],
          exclude: productionGates,
        },
      },
      {
        define: { __GWEN_DEV__: "false" },
        resolve: { alias: gwenSourceAliases() },
        test: {
          name: "prod",
          ...run,
          // Runs its own paths only: see `engine-mode.ts`.
          include: ["bench/alloc/frame-alloc.gate.ts", ...productionGates],
        },
      },
    ],
  },
});
