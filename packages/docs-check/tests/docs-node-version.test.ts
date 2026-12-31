import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const PACKAGES = ["vite", "app", "kit"];

const INSTALL_PAGES = [
  "README.md",
  "docs/guide/installation.md",
  "docs/fr/guide/installation.md",
  "docs/guide/quick-start.md",
  "docs/fr/guide/quick-start.md",
  "internals-docs/contributing.md",
];

// The name with its dot, then a number: the measures written `Node 22` are not version lines.
const VERSION = /Node\.js\*{0,2}\s*(?:(?:≥|>=)\s*)?(\d+)/g;

function read(page: string): string {
  return readFileSync(path.join(root, page), "utf8");
}

function nodeRange(name: string): string | undefined {
  const manifest: unknown = JSON.parse(read(`packages/${name}/package.json`));
  if (typeof manifest !== "object" || manifest === null || !("engines" in manifest)) return;
  const { engines } = manifest;
  if (typeof engines !== "object" || engines === null || !("node" in engines)) return;
  return typeof engines.node === "string" ? engines.node : undefined;
}

/** Lowest version of each `||` side of the ranges the three packages declare. */
function floors(): string[] {
  const sides = PACKAGES.flatMap((name) => nodeRange(name)?.split("||") ?? []);
  return [...new Set(sides.map((side) => side.trim().replace(/^(\^|>=)\s*/, "")))];
}

function versionLines(text: string): { number: number; line: string; majors: string[] }[] {
  return text.split("\n").flatMap((line, index) => {
    const majors = [...line.matchAll(VERSION)].map((match) => String(match[1]));
    return majors.length === 0 ? [] : [{ number: index + 1, line, majors }];
  });
}

/** `page:line` of every version line that does not name the floors, no more, no less. */
function problems(page: string, text: string, wanted: string[]): string[] {
  const wantedMajors = wanted.map((floor) => floor.split(".")[0]);
  return versionLines(text)
    .filter(({ line, majors }) => {
      const named = new Set(line.match(/\d+\.\d+\.\d+/g));
      return !(
        named.size === wanted.length &&
        wanted.every((floor) => named.has(floor)) &&
        majors.every((major) => wantedMajors.includes(major))
      );
    })
    .map(({ number }) => `${page}:${number}`);
}

function markdownUnder(dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".vitepress") return [];
    const child = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return markdownUnder(child);
    return entry.name.endsWith(".md") ? [child] : [];
  });
}

/** A real page, its only version line, and the floors it is checked against. */
function cleanPage() {
  const page = "docs/guide/installation.md";
  const text = read(page);
  const wanted = floors();
  expect(wanted).not.toEqual([]);
  expect(problems(page, text, wanted)).toEqual([]);
  const [found] = versionLines(text);
  if (found === undefined) throw new Error(`${page} has no Node.js version line`);
  const withLine = (line: string): string => text.replace(found.line, () => line);
  return { page, wanted, line: found.line, at: [`${page}:${found.number}`], withLine };
}

describe("Node.js versions of @gwenjs/vite, app, kit and of the docs", () => {
  it("vite, app and kit declare one node range", () => {
    const ranges = PACKAGES.map(nodeRange);

    expect(ranges).toEqual(PACKAGES.map(() => expect.any(String)));
    expect(new Set(ranges).size).toBe(1);
  });

  it("the six install pages name the floors of the node range", () => {
    const silent = INSTALL_PAGES.filter((page) => versionLines(read(page)).length === 0);

    expect(silent).toEqual([]);
    expect(INSTALL_PAGES.flatMap((page) => problems(page, read(page), floors()))).toEqual([]);
  });

  it("every Node.js version line of the docs names the floors of the range", () => {
    const pages = ["README.md", "internals-docs/contributing.md", ...markdownUnder("docs")];
    const withVersion = pages.filter((page) => versionLines(read(page)).length > 0);

    // Positive control: the walk reaches the pages known to give a version.
    expect(withVersion).toEqual(expect.arrayContaining(INSTALL_PAGES));
    expect(pages.flatMap((page) => problems(page, read(page), floors()))).toEqual([]);
  });

  it("a real page with another Node version fails and is named", () => {
    const { page, wanted, line, at, withLine } = cleanPage();
    const others = [
      "- Node.js 18+, pnpm 8+",
      // Right floors, wrong major.
      line.replace(/Node\.js \d+/, "Node.js 18"),
      // One version too many.
      `${line} (18.20.8)`,
    ];

    for (const other of others) {
      expect(problems(page, withLine(other), wanted), other).toEqual(at);
    }
  });

  it("a real page with only one of the two Node versions fails and is named", () => {
    const { page, wanted, at, withLine } = cleanPage();
    expect(wanted).toHaveLength(2);

    for (const floor of wanted) {
      const only = `- Node.js ≥ ${floor}, pnpm 8+`;
      expect(problems(page, withLine(only), wanted), only).toEqual(at);
    }
  });
});
