import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The two pages and the title of the section this guard reads: Physics Service. */
const PAGES: Record<string, readonly string[]> = {
  "docs/api/physics2d.md": ["Physics Service"],
  "docs/fr/api/physics2d.md": ["Service de physique"],
};

/** The symbols whose signature fence imports them from the package and binds them to a type. */
const SIGNATURES = ["usePhysics2D"];

function read(file: string): string {
  return readFileSync(path.join(repoRoot, file), "utf8");
}

/** The text of the level-2 section that starts with `## <title>`, up to the next level-2 heading. */
function section(file: string, title: string): string {
  const lines = read(file).split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`## ${title}`));
  expect(start, `${file}: ${title} heading`).toBeGreaterThanOrEqual(0);
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start, end === -1 ? undefined : end).join("\n");
}

/** The fences of those sections, with the line they have in the page. */
function fencesOf(file: string): Fence[] {
  return (PAGES[file] ?? []).flatMap((title) => {
    const text = section(file, title);
    const offset = read(file)
      .split(/\r?\n/)
      .findIndex((line) => line.startsWith(`## ${title}`));
    return extractFences(text, file).map((fence) => ({ ...fence, line: fence.line + offset }));
  });
}

/** The `{ names }` of every import of `code`, with the specifier it comes from. */
function imports(code: string): { names: string[]; from: string }[] {
  return [...code.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)].map(
    (match) => ({
      names: (match[1] ?? "").split(",").map((name) => name.trim().replace(/^type\s+/, "")),
      from: match[2] ?? "",
    }),
  );
}

/** The fence that binds `name` as `const sig: <type> = name; void sig;`. */
function bindingFence(file: string, name: string): Fence | undefined {
  const binding = new RegExp(`const sig:[\\s\\S]*?=\\s*${name};\\s*void sig;`);
  return fencesOf(file).find((fence) => binding.test(fence.code));
}

describe("physics2d api signatures", () => {
  it("physics2d api: no fence declares a symbol or re-declares an exported type", () => {
    for (const file of Object.keys(PAGES)) {
      const fences = fencesOf(file);
      expect(fences.length, `${file}: fences of the section`).toBeGreaterThan(0);
      const found = fences.map((fence) => ({
        where: `${file}:${fence.line}`,
        unguarded: fence.tag !== "check",
        declares: /\bdeclare\b/.test(fence.code),
        interface: /^\s*(?:export\s+)?interface\b/m.test(fence.code),
      }));
      expect(found.filter((entry) => entry.unguarded || entry.declares || entry.interface)).toEqual(
        [],
      );
    }
  });

  it("physics2d api: each signature fence imports its symbol from the package and binds it", () => {
    for (const file of Object.keys(PAGES)) {
      for (const name of SIGNATURES) {
        const fence = bindingFence(file, name);
        expect(fence, `${file}: fence that binds ${name}`).toBeDefined();
        const code = fence?.code ?? "";
        const from = imports(code)
          .filter((entry) => entry.names.includes(name))
          .map((entry) => entry.from);
        expect({ file, name, from }).toEqual({ file, name, from: ["@gwenjs/physics2d"] });
        expect(code, `${file}: ${name} binding is not derived from the symbol`).not.toMatch(
          new RegExp(`typeof\\s+${name}`),
        );
      }
    }
  });
});
