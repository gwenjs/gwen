/**
 * Vitest config of the scene frame gate. The unit config excludes `bench/**`, so the gate has its own.
 *   pnpm --filter @gwenjs/core exec vitest run --config bench/scene-frame.config.ts --project prod
 * The gate runs in the `prod` project. The `dev` project only runs the cases that hold no timing.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

import { gwenSourceAliases } from "../../../vitest.aliases.ts";

const alias = gwenSourceAliases();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const shared = {
  root,
  globals: true,
  environment: "node" as const,
  include: ["bench/scene-frame*.test.ts"],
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
    ],
  },
});
