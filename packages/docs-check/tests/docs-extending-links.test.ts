import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences } from "../src/fences.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const GUIDE = "docs/kit/extending-a-plugin.md";

function text(rel: string): string {
  const full = path.join(root, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

/** Rule `n` of the section "Where official plugins live" of `CONTRIBUTING.md`, whitespace collapsed. */
function rule(n: number): string {
  const lines = text("CONTRIBUTING.md").split("\n");
  const heading = lines.indexOf("## Where official plugins live");
  if (heading === -1) return "";
  const rest = lines.slice(heading + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  const body = end === -1 ? rest : rest.slice(0, end);
  const start = body.findIndex((line) => line.startsWith(`${n}. `));
  if (start === -1) return "";
  const after = body.slice(start + 1);
  const next = after.findIndex((line) => /^\d+\. /.test(line));
  const own = [body[start] ?? "", ...(next === -1 ? after : after.slice(0, next))];
  return own.join("\n").replace(/\s+/g, " ").trim();
}

/** Body of the first `{ ... }` that follows `from` in `code`, braces balanced; "" when absent. */
function braceBody(code: string, from: number): string {
  const open = code.indexOf("{", from);
  if (open === -1) return "";
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    if (code[index] === "{") depth += 1;
    if (code[index] === "}") depth -= 1;
    if (depth === 0) return code.slice(open, index + 1);
  }
  return "";
}

describe("pages that point at the extending guide", () => {
  it.each([
    ["docs/kit/composing.md", "### Requirements", "### Plugin Dependency", "/kit"],
    ["docs/fr/kit/composing.md", "### Prérequis", "### Dépendance entre plugins", "/fr/kit"],
  ])(
    "%s has the section %s, links the guide and no setup() installs a plugin",
    (rel, title, old, base) => {
      const page = text(rel);
      expect(page.split("\n")).toContain(title);
      expect(page.split("\n")).not.toContain(old);
      expect(page).toContain(`](${base}/extending-a-plugin)`);
      for (const fence of extractFences(page, rel)) {
        const start = fence.code.indexOf("setup(");
        if (start !== -1)
          expect(braceBody(fence.code, start), `${rel}:${fence.line}`).not.toContain(".use(");
      }
    },
  );

  it("rule 7 of CONTRIBUTING points at the guide, and the guide exists", () => {
    expect(rule(7)).toContain("docs/kit/extending-a-plugin.md");
    expect(existsSync(path.join(root, GUIDE))).toBe(true);
  });

  it.each([
    ["docs/kit/custom-plugin.md", "(/kit/extending-a-plugin)"],
    ["docs/fr/kit/custom-plugin.md", "(/fr/kit/extending-a-plugin)"],
    ["docs/kit/plugin-conformance.md", "(/kit/extending-a-plugin)"],
    ["docs/fr/kit/plugin-conformance.md", "(/fr/kit/extending-a-plugin)"],
    ["docs/kit/overview.md", "(/kit/extending-a-plugin)"],
    ["docs/fr/kit/overview.md", "(/fr/kit/extending-a-plugin)"],
  ])("%s links the guide", (rel, link) => {
    expect(text(rel)).toContain(link);
  });
});
