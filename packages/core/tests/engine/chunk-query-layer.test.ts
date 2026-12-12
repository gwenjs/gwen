import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "../../src/engine/chunk-query.ts"), "utf8");
const baseline = readFileSync(join(here, "../../../../architecture/baseline.json"), "utf8");

/** Module specifier and names of every `import type { ... } from "..."` statement. */
function typeImports(text: string): { names: string[]; from: string }[] {
  const pattern = /^import type \{([^}]*)\} from "([^"]+)";/gm;
  return [...text.matchAll(pattern)].map((match) => ({
    names: (match[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name.length > 0),
    from: match[2] ?? "",
  }));
}

it("chunk-query imports its three type names from the schema package", () => {
  const names = typeImports(source)
    .filter((entry) => entry.from === "@gwenjs/schema")
    .flatMap((entry) => entry.names);
  expect(names).toContain("ComponentDef");
  expect(names).toContain("EntityAccessor");
  expect(names).toContain("LiveQuery");
});

it("chunk-query has no import from the system layer", () => {
  const fromSystem = [...source.matchAll(/from "([^"]+)"/g)]
    .map((match) => match[1] ?? "")
    .filter((from) => from.includes("/system/"));
  expect(fromSystem).toEqual([]);
});

it("the baseline has no layers row for chunk-query", () => {
  const rows = baseline.split("\n").filter((line) => line.includes('"rule":"layers:@gwenjs/core"'));
  expect(rows.length).toBeGreaterThan(0);
  const chunkRows = rows.filter((line) =>
    line.includes('"file":"packages/core/src/engine/chunk-query.ts"'),
  );
  expect(chunkRows).toEqual([]);
});
