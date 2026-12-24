/**
 * The vitest project that tests/isolated-server-close.test.ts runs as a child: its cases pass,
 * and the run must still fail, from the optimizer errors that nothing catches.
 */

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["case.ts"],
    globalSetup: [fileURLToPath(new URL("../../vite-cache-root.setup.ts", import.meta.url))],
  },
});
