/** The Vite HMR runtime reads the `hot*` names from `@gwenjs/core/hmr`, not from `internal`. */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const runtimeSource = fileURLToPath(new URL("../src/hmr/runtime.ts", import.meta.url));

it("the hmr runtime imports from @gwenjs/core/hmr", () => {
  const source = readFileSync(runtimeSource, "utf8");
  const specifiers = [...source.matchAll(/from "(@gwenjs\/core[^"]*)"/g)].map((m) => m[1]);
  expect(specifiers).toContain("@gwenjs/core/hmr");
  expect(specifiers).not.toContain("@gwenjs/core/internal");
  expect(source).toMatch(/hotReplaceSystem,?[\s\S]*\} from "@gwenjs\/core\/hmr";/);
  expect(source).toContain(
    'import type { GwenHotKind, GwenHotReloadReason, GwenHotReport } from "@gwenjs/core/hmr";',
  );
});
