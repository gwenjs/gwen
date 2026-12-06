import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("actors page — the cascade table of a despawned parent", () => {
  it.each([{ file: "docs/essentials/actors.md" }, { file: "docs/fr/essentials/actors.md" }])(
    "$file says a pooled child is released when its parent is despawned",
    ({ file }) => {
      const page = readFileSync(path.join(repoRoot, file), "utf8");
      expect(page).toContain("| `despawn()` | `release()` | `despawn()` |");
    },
  );
});
