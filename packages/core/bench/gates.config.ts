/**
 * Vitest config of the perf gates. The unit config excludes `bench/**`, so the gates have their own.
 *   pnpm --filter @gwenjs/core exec vitest run --config bench/gates.config.ts --reporter=default
 * Every `bench/**\/*.test.ts` is a gate, but the scene frame one: `scene-frame.config.ts` runs it.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defaultExclude, defineConfig } from "vitest/config";

import { gwenSourceAliases } from "../../../vitest.aliases.ts";

const alias = gwenSourceAliases();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const shared = {
  root,
  globals: true,
  environment: "node" as const,
  include: ["bench/**/*.test.ts"],
  exclude: [...defaultExclude, "bench/scene-frame*"],
};

export default defineConfig({
  resolve: { alias },
  test: {
    // Two timed files must not share the runner.
    fileParallelism: false,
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
    ],
  },
});
