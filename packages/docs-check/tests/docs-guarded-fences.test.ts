import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFences, type Fence } from "../src/fences.js";
import { collectGuarded, guardedPagesOnDisk } from "../src/guarded-pages.js";
import { guideFenceProblems, type GuidePage } from "../src/guide-fences.js";
import { runSnippet } from "../src/run.js";
import { checkFences } from "../src/snippets.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const MARKER = "<!-- docs-check: guarded -->";
const SECTION_MARKER = "<!-- docs-check: guarded-section -->";

/** The essentials pages that carry the page marker, today. */
const MARKED = [
  "cameras",
  "prefabs",
  "engine",
  "components",
  "hooks",
  "scenes",
  "scene-navigation",
  "architecture",
  "time-and-pause",
  "zones",
  "systems",
  "layouts",
  "actors",
];

const MARKED_FILES = [
  ...MARKED.map((name) => `docs/essentials/${name}.md`),
  ...MARKED.map((name) => `docs/fr/essentials/${name}.md`),
].sort();

/** The API pages guarded by section markers, not by a page marker. */
const SECTION_MARKED_FILES = ["docs/api/physics2d.md", "docs/fr/api/physics2d.md"];

const PHYSICS2D_SECTIONS: Record<string, readonly string[]> = {
  "docs/api/physics2d.md": [
    "## Plugin Setup",
    "## Composables",
    "## Colliders",
    "## Pose and ownership",
    "## Events",
    "## Layers",
    "## Physics Service",
  ],
  "docs/fr/api/physics2d.md": [
    "## Configuration du plugin",
    "## Composables",
    "## Colliders",
    "## Pose et possession",
    "## Événements",
    "## Couches",
    "## Service de physique",
  ],
};

const PHYSICS2D_FENCES = 29;

const DISK = guardedPagesOnDisk();
const FOUND = collectGuarded(DISK);
const GUARDED_PAGES = DISK.filter((page) => FOUND.pages.includes(page.file));

function tsFences(pages: readonly GuidePage[]): Fence[] {
  return pages
    .flatMap((page) => extractFences(page.markdown, page.file))
    .filter((fence) => fence.language === "ts" || fence.language === "typescript");
}

const EN = GUARDED_PAGES.filter((page) => !page.file.startsWith("docs/fr/"));
const FR = GUARDED_PAGES.filter((page) => page.file.startsWith("docs/fr/"));

interface GuardReport {
  problems: string[];
  failures: string[];
  fences: Fence[];
}

/** What the guard reports for `pages`: marker problems and the compile failures of the guarded fences. */
function guardReport(pages: readonly GuidePage[]): GuardReport {
  const found = collectGuarded(pages);
  return {
    problems: found.problems,
    failures: checkFences(found.fences).map((failure) => failure.message),
    fences: found.fences,
  };
}

describe("guarded essentials fences", () => {
  it("a section marker guards its section, not the rest of its page", () => {
    const page = (file: string): GuidePage => ({
      file,
      markdown: [
        "# Page",
        "",
        "```ts",
        "const outside: number = 'x';",
        "```",
        "",
        "<!-- docs-check: guarded-section -->",
        "## Guarded",
        "",
        "```ts check",
        "const inside: number = 1;",
        "```",
        "",
      ].join("\n"),
    });
    const report = guardReport([
      page("docs/essentials/section-only.md"),
      page("docs/fr/essentials/section-only.md"),
    ]);
    expect(report.problems).toEqual([]);
    expect(report.failures).toEqual([]);
    expect(report.fences.map((fence) => fence.line)).toEqual([10, 10]);
  });

  it("layouts: no ts fence of the guarded essentials pages is untagged", () => {
    expect(guardReport(DISK).problems).toEqual([]);
  });

  it("layouts: every ts fence of the guarded essentials pages compiles and every run fence runs", async () => {
    const { fences } = guardReport(DISK);
    const compiled = fences.filter((fence) => fence.tag === "check" || fence.tag === "run");
    expect(compiled).toHaveLength(fences.length);
    expect(fences.length).toBeGreaterThan(0);
    expect(guardReport(DISK).failures).toEqual([]);
    for (const fence of compiled.filter((entry) => entry.tag === "run")) {
      await runSnippet(fence.code, fence.file, fence.line);
    }
  });

  it("layouts: EN and FR guarded essentials pages hold the same ts fence tags", () => {
    expect(FOUND.problems.filter((text) => text.includes("tag sequence differs"))).toEqual([]);

    const tagged: GuidePage = {
      file: "docs/essentials/page.md",
      markdown: "# Page\n\n```ts check\nconst a: number = 1;\n```\n",
    };
    const untagged: GuidePage = {
      file: "docs/fr/essentials/page.md",
      markdown: "# Page\n\n```ts\nconst a: number = 1;\n```\n",
    };
    expect(guideFenceProblems([tagged, untagged], [])).toEqual([
      "docs/fr/essentials/page.md:3 untagged fence",
    ]);
  });

  it("layouts: the scene examples read layout.refs only inside onEnter, after load()", () => {
    const layoutPages = [...EN, ...FR].filter((page) => path.basename(page.file) === "layouts.md");
    const scenes = tsFences(layoutPages).filter((fence) => fence.code.includes("defineScene("));
    expect(scenes).toHaveLength(4);
    for (const fence of scenes) {
      const where = `${fence.file}:${fence.line}`;
      const enter = fence.code.indexOf("onEnter(");
      const exit = fence.code.indexOf("onExit(");
      const outside = fence.code.slice(0, enter) + fence.code.slice(exit);
      expect({ where, readsRefsOutsideOnEnter: outside.includes(".refs") }).toEqual({
        where,
        readsRefsOutsideOnEnter: false,
      });
    }
  });

  it("actors: FR holds the same ts fence tag sequence as EN", () => {
    const tags = (root: string): Fence["tag"][] => {
      const file = `${root}/essentials/actors.md`;
      const markdown = readFileSync(path.join(repoRoot, file), "utf8");
      return tsFences([{ file, markdown }]).map((fence) => fence.tag);
    };
    expect(tags("docs/fr")).toEqual(tags("docs"));
  });

  it("actors: every ts fence of both pages is tagged check or run", () => {
    const tags = ["docs", "docs/fr"].flatMap((root) => {
      const file = `${root}/essentials/actors.md`;
      const markdown = readFileSync(path.join(repoRoot, file), "utf8");
      return tsFences([{ file, markdown }]).map((fence) => ({
        where: `${file}:${fence.line}`,
        tag: fence.tag === "check" || fence.tag === "run" ? fence.tag : null,
      }));
    });
    expect(tags.length).toBeGreaterThan(0);
    expect(tags.filter((entry) => entry.tag === null)).toEqual([]);
  });

  it("each camera actor of the guarded pages calls useCamera once", () => {
    const calls = (text: string): number => text.match(/use(?:XR)?Camera\(/g)?.length ?? 0;
    const cameraPages = [...EN, ...FR].filter((page) =>
      ["cameras.md", "prefabs.md"].includes(path.basename(page.file)),
    );
    for (const fence of tsFences(cameraPages)) {
      const [outside = "", ...actors] = fence.code.split("defineActor(");
      const where = `${fence.file}:${fence.line}`;
      expect({ where, outside: calls(outside) }).toEqual({ where, outside: 0 });
      for (const actor of actors) {
        expect({ where, extraCalls: Math.max(0, calls(actor) - 1) }).toEqual({
          where,
          extraCalls: 0,
        });
      }
    }
  });

  it("the markers select the 13 essentials pages", () => {
    const essentials = FOUND.pages.filter((file) => /^docs\/(?:fr\/)?essentials\//.test(file));
    expect([...essentials].sort()).toEqual(MARKED_FILES);
    expect(FOUND.problems).toEqual([]);
  });

  it("the markers select the two physics2d api pages beside the essentials pages", () => {
    const core = ["docs/api/core.md", "docs/fr/api/core.md"];
    const others = FOUND.pages.filter(
      (file) => !/^docs\/(?:fr\/)?essentials\//.test(file) && !core.includes(file),
    );
    expect([...others].sort()).toEqual([...SECTION_MARKED_FILES].sort());
    expect(FOUND.problems).toEqual([]);
  });

  it("physics2d: the markers select the 29 fences of seven sections in EN and FR", () => {
    for (const file of SECTION_MARKED_FILES) {
      const lines = readFileSync(path.join(repoRoot, file), "utf8").split(/\r?\n/);
      const headings = lines.flatMap((text, index) => {
        if (text.trim() !== SECTION_MARKER) return [];
        const next = lines.slice(index + 1).find((line) => line.trim() !== "");
        return [next?.replace(/\s*\{#.*\}$/, "")];
      });
      expect({ file, headings }).toEqual({ file, headings: PHYSICS2D_SECTIONS[file] });
      expect({ file, fences: FOUND.fences.filter((fence) => fence.file === file).length }).toEqual({
        file,
        fences: PHYSICS2D_FENCES,
      });
    }
    expect(FOUND.problems).toEqual([]);
  });

  it("physics2d: the 29 guarded fences are all check, same code EN and FR", () => {
    const fencesOf = (file: string): Fence[] => FOUND.fences.filter((fence) => fence.file === file);
    const [en = [], fr = []] = SECTION_MARKED_FILES.map(fencesOf);
    expect(en.map((fence) => fence.tag)).toEqual(
      Array<Fence["tag"]>(PHYSICS2D_FENCES).fill("check"),
    );
    expect(fr.map((fence) => fence.tag)).toEqual(
      Array<Fence["tag"]>(PHYSICS2D_FENCES).fill("check"),
    );
    expect(fr.map((fence) => fence.code)).toEqual(en.map((fence) => fence.code));
  });

  it("physics2d: every one of the 29 guarded fences compiles", () => {
    const fences = FOUND.fences.filter((fence) => SECTION_MARKED_FILES.includes(fence.file));
    expect(fences).toHaveLength(2 * PHYSICS2D_FENCES);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
  });

  it("each guarded page carries the page marker after its frontmatter", () => {
    const heads = MARKED_FILES.map((file) => {
      const lines = readFileSync(path.join(repoRoot, file), "utf8").split(/\r?\n/);
      return { file, open: lines[0], close: lines[3], marker: lines[4] };
    });
    expect(heads).toEqual(
      MARKED_FILES.map((file) => ({ file, open: "---", close: "---", marker: MARKER })),
    );
  });

  it("README documents both markers", () => {
    const readme = readFileSync(path.join(repoRoot, "packages/docs-check/README.md"), "utf8");
    expect(readme).toContain(MARKER);
    expect(readme).toContain(SECTION_MARKER);
    expect(readme).not.toContain("`GUARDED`");
  });

  it("the hand-written list is gone", () => {
    const source = readFileSync(fileURLToPath(import.meta.url), "utf8");
    expect(/const GUARDED[ :=]/.test(source)).toBe(false);
  });
});

describe("api core guarded sections", () => {
  const API_EN = "docs/api/core.md";
  const API_FR = "docs/fr/api/core.md";
  const SECTIONS = [
    "setupGwen(options)",
    "useEngine()",
    "engine.getCapacity()",
    "isEntityDormant(engine, id)",
    "engine.timeScale",
    "defineSystem(setup)",
    "useQuery(components)",
  ];
  /** The section heading each of the 13 guarded fences sits under, in page order. */
  const FENCE_SECTIONS = [0, 0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6].map((index) => SECTIONS[index]);
  /** The first fence of each section that documents a signature (every section but `timeScale`). */
  const SIGNATURE_FENCES = [0, 2, 4, 6, 9, 11];

  const found = collectGuarded(DISK);
  const fencesOf = (file: string): Fence[] => found.fences.filter((fence) => fence.file === file);

  /** The heading text above `line` in `file` (levels 3 and 4). */
  function headingAbove(file: string, line: number): string | undefined {
    const markdown = DISK.find((page) => page.file === file)?.markdown ?? "";
    const heads = markdown
      .split(/\r?\n/)
      .map((text, index) => ({ line: index + 1, title: /^#{3,4}\s+(.+)$/.exec(text)?.[1] }))
      .filter((head) => head.title !== undefined && head.line < line);
    return heads[heads.length - 1]?.title;
  }

  it("api core: the guarded sections of both pages hold 13 ts fences each", () => {
    for (const file of [API_EN, API_FR]) {
      const fences = fencesOf(file);
      expect({ file, count: fences.length }).toEqual({ file, count: 13 });
      expect({ file, sections: fences.map((fence) => headingAbove(file, fence.line)) }).toEqual({
        file,
        sections: FENCE_SECTIONS,
      });
    }
  });

  it("api core: the 13 guarded fences of each page are check or run with equal EN and FR tags", () => {
    const tags = (file: string): Fence["tag"][] => fencesOf(file).map((fence) => fence.tag);
    expect(tags(API_EN)).toHaveLength(13);
    expect(tags(API_FR)).toHaveLength(13);
    for (const file of [API_EN, API_FR]) {
      expect(tags(file).filter((tag) => tag !== "check" && tag !== "run")).toEqual([]);
    }
    expect(tags(API_FR)).toEqual(tags(API_EN));
    expect(
      found.problems.filter((text) => text.startsWith(API_EN) || text.startsWith(API_FR)),
    ).toEqual([]);
  });

  it("api core: the 26 guarded fences compile", () => {
    const fences = [...fencesOf(API_EN), ...fencesOf(API_FR)];
    expect(fences).toHaveLength(26);
    expect(checkFences(fences).map((failure) => failure.message)).toEqual([]);
    for (const file of [API_EN, API_FR]) {
      const signatures = SIGNATURE_FENCES.map((index) => fencesOf(file)[index]?.code ?? "");
      expect(signatures).toHaveLength(6);
      for (const code of signatures) {
        expect(code).toMatch(/import (?:type )?\{[^}]+\} from ["']@gwenjs\/core(?:\/system)?["']/);
        expect(code).not.toContain("declare ");
      }
    }
  });

  it("api core: the section markers add the 2 api core pages to the 12 essentials pages", () => {
    expect([...FOUND.pages].sort()).toEqual(
      [...MARKED_FILES, API_EN, API_FR, ...SECTION_MARKED_FILES].sort(),
    );
    expect(FOUND.problems).toEqual([]);
  });
});
