import { ENGINE_ENTRY_ROWS } from "../../packages/vite/src/pipeline/engine-entries.ts";

// `#gwen/<x>` is a build id: the shipped dist of a plugin package keeps it, and a consumer build
// maps it to the core entry. A plain vitest run has no such build, so map each row the same way.
// `testTimeout`: the `tsc` cases run a full type-check of an example, which takes about 5 s on a CI runner.
export default {
  // Core source reads `__GWEN_DEV__` when it loads, so a run on the source needs the dev value.
  define: { __GWEN_DEV__: "true" },
  resolve: {
    alias: ENGINE_ENTRY_ROWS.map((row) => ({
      find: new RegExp(`^${row.id}$`),
      replacement: row.target,
    })),
  },
  test: {
    environment: "node",
    include: ["e2e/build-output.spec.ts", "tests/**/*.test.ts"],
    testTimeout: 60_000,
  },
};
