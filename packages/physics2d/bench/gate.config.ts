/**
 * Vitest config of the physics2d perf gate. No `projects`: the gate measures once.
 *   pnpm --filter @gwenjs/physics2d exec vitest run --config bench/gate.config.ts
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

import { gwenSourceAliases } from "../../../vitest.aliases.ts";

export default defineConfig({
  resolve: { alias: gwenSourceAliases() },
  test: {
    root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    environment: "node",
    include: ["bench/physics2d.gate.ts"],
  },
});
