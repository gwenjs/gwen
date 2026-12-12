import { defineConfig } from "vitest/config";
import { gwenSourceAliases } from "../../vitest.aliases.ts";

// Tests that name several packages. The real-WASM run and the allocation gate have their own configs.
const alias = gwenSourceAliases();

export default defineConfig({
  resolve: { alias },
  define: { __GWEN_DEV__: "true" },
  test: {
    environment: "node",
    testTimeout: 60_000,
    include: ["tests/*.test.ts"],
    typecheck: {
      enabled: true,
      include: ["tests/types/**/*.test-d.ts"],
      tsconfig: "tsconfig.types.json",
    },
  },
});
