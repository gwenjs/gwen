import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = "docs/api/kit.md";

/** The text of a repo file, or "" when it does not exist, so a missing page fails on an assertion. */
function textOf(file: string): string {
  try {
    return readFileSync(path.join(repoRoot, file), "utf8");
  } catch {
    return "";
  }
}

/** The body of the `## Module features` section of the page. */
function section(page: string): string {
  const start = page.search(/^## Module features$/m);
  if (start < 0) return "";
  const rest = page.slice(start + "## Module features".length);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

describe("kit page — module features", () => {
  it("kit.md shows function form and off", () => {
    const body = section(textOf(PAGE));
    expect(body).toContain("features(options)");
    expect(body).toContain("off: true");
    expect(body).toContain("VITE:FEATURE_OFF");
    expect(body).toContain("APP:CONFIG_INVALID");
  });
});
