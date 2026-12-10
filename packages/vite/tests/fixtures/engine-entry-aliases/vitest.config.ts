// A project config that never reads the repository alias file: only the exported alias list.
import { defineConfig } from "vitest/config";
import { engineEntryAliases } from "../../../src/engine-entry-aliases.ts";

export default defineConfig({
  resolve: { alias: engineEntryAliases() },
  test: { environment: "node", include: ["*.check.ts"] },
});
