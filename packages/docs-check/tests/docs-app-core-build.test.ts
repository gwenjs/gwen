import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function page(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** Text from `head` to the next heading of the same or a higher level, or the next comment. */
function section(source: string, head: string): string {
  const start = source.indexOf(head);
  if (start < 0) return "";
  const level = head.match(/^#+/)?.[0].length ?? 1;
  const rest = source.slice(start + head.length);
  const stop = rest.search(new RegExp(`^(#{1,${level}} |<!--)`, "m"));
  return (stop < 0 ? rest : rest.slice(0, stop)).replace(/\s+/g, " ");
}

describe("app pages — the core build comes from the modules", () => {
  it.each([
    {
      file: "docs/api/errors.md",
      parts: ["two modules declare different core builds", "meta.coreBuild.id", "same core build"],
    },
    {
      file: "docs/fr/api/errors.md",
      parts: [
        "deux modules déclarent des builds du noyau différents",
        "meta.coreBuild.id",
        "même build du noyau",
      ],
    },
  ])("errors pages state the two-module cause and fix in $file", ({ file, parts }) => {
    const body = section(page(file), "### APP:CONFIG_CONFLICT {#app-config-conflict}");
    for (const part of parts) expect(body).toContain(part);
  });

  it.each([
    {
      file: "docs/api/app.md",
      parts: ["APP:CONFIG_CONFLICT", "two modules", "meta.coreBuild.id", "`resolveGwenConfig`"],
      stale: "Auto-detected from `modules` when omitted",
    },
    {
      file: "docs/fr/api/app.md",
      parts: ["APP:CONFIG_CONFLICT", "deux modules", "meta.coreBuild.id", "`resolveGwenConfig`"],
      stale: "Détectée automatiquement depuis `modules` si omise",
    },
  ])("app pages state the refusal in Migration in $file", ({ file, parts, stale }) => {
    const source = page(file);
    const body = section(source, "## Migration");
    expect(body).not.toBe("");
    for (const part of parts) expect(body).toContain(part);
    expect(source).not.toContain(stale);
  });
});
