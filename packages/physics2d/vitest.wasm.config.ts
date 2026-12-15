import { defaultExclude, defineConfig } from "vitest/config";

import { gwenSourceAliases } from "../../vitest.aliases.ts";

const alias = gwenSourceAliases();

const shared = {
  globals: false,
  environment: "node" as const,
  include: ["tests/integration-wasm/**/*.test.{ts,js}"],
  exclude: [...defaultExclude],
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
