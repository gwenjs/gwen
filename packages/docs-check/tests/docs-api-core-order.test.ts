import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const API_EN = "docs/api/core.md";
const API_FR = "docs/fr/api/core.md";
const LAST_ENTRY = "useComponent(def) / useComponent(entityId, def)";
const BARE_ENTRIES = new Set(["engine.timeScale", "Types", "SceneOptions", "CoreErrorCodes"]);
const ROOT_SECTIONS = [
  "defineComponent(options)",
  "Types",
  "createLogger(tag, options?)",
  "CoreErrorCodes",
];

const read = (file: string): string => readFileSync(path.join(repoRoot, file), "utf8");

/** The headings of level `from` to 4 outside fences (default `###` and `####`), in page order. */
function headings(file: string, from = 3): string[] {
  const titles: string[] = [];
  let fence: string | undefined;
  for (const text of read(file).split(/\r?\n/)) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
    if (mark !== undefined) {
      if (fence === undefined) fence = mark;
      else if (mark.startsWith(fence)) fence = undefined;
      continue;
    }
    if (fence !== undefined) continue;
    const title = new RegExp(`^#{${from},4}\\s+(.+?)\\s*$`).exec(text)?.[1];
    if (title !== undefined) titles.push(title);
  }
  return titles;
}

/** The entry headings: a title with a `(`, or one of the four bare titles. */
const entries = (file: string): string[] =>
  headings(file).filter((title) => title.includes("(") || BARE_ENTRIES.has(title));

/** The entries up to and including `useComponent`. */
function head(file: string): string[] {
  const all = entries(file);
  return all.slice(0, all.indexOf(LAST_ENTRY) + 1);
}

/** The names of the `.` export of the public API snapshot, values and types. */
function rootExports(): string[] {
  const snapshot: unknown = JSON.parse(read("packages/core/public-api.snap.json"));
  if (typeof snapshot !== "object" || snapshot === null || !("." in snapshot)) return [];
  const root = snapshot["."];
  if (typeof root !== "object" || root === null) return [];
  return Object.values(root).flatMap((names) =>
    Array.isArray(names) ? names.filter((name): name is string => typeof name === "string") : [],
  );
}

describe("api core order", () => {
  it("api core order: the FR entry headings up to useComponent follow the EN order", () => {
    const en = head(API_EN);
    expect(en).toHaveLength(15);
    expect(head(API_FR)).toEqual(en);
  });

  it("api core order: EN holds the four root sections that only FR had", () => {
    const en = entries(API_EN);
    const start = en.indexOf("engine.timeScale");
    expect(en.slice(start + 1, start + 5)).toEqual(ROOT_SECTIONS);
    const exported = rootExports();
    for (const name of ["defineComponent", "Types", "createLogger", "CoreErrorCodes"]) {
      expect(exported).toContain(name);
    }
  });

  it("api core order: the FR scene block follows the layout sections as in EN", () => {
    const all = headings(API_FR, 2);
    expect({ after: "useTransform3D()", next: all[all.indexOf("useTransform3D()") + 1] }).toEqual({
      after: "useTransform3D()",
      next: "Scènes",
    });
    expect({
      after: "redirect(scene, params?)",
      next: all[all.indexOf("redirect(scene, params?)") + 1],
    }).toEqual({ after: "redirect(scene, params?)", next: "Utilitaires" });
    expect(entries(API_FR)).toEqual(entries(API_EN));
  });

  it("api core order: the useSystem section states one plugin and a SystemHandle EN and FR", () => {
    const SCENE_ORDER = [
      "defineScene(name, factory, options?)",
      "useSystem(plugin)",
      "onEnter(cb)",
      "onExit(cb)",
      "onPreload(cb)",
      "SceneOptions",
      "useScenes()",
    ];
    for (const file of [API_EN, API_FR]) {
      const titles = entries(file);
      const start = titles.indexOf(SCENE_ORDER[0] ?? "");
      expect({ file, scene: titles.slice(start, start + SCENE_ORDER.length) }).toEqual({
        file,
        scene: SCENE_ORDER,
      });
      expect({ file, plural: titles.includes("useSystem(plugins)") }).toEqual({
        file,
        plural: false,
      });
      const lines = read(file).split(/\r?\n/);
      const from = lines.findIndex((text) => /^#{3,4}\s+useSystem\(plugin\)\s*$/.test(text));
      const to = lines.findIndex((text, index) => index > from && /^#{3,4}\s/.test(text));
      const section = lines.slice(from, to).join("\n");
      expect(section).toContain(
        "useSystem(plugin: GwenPlugin & Partial<DiscoverablePlugin>): SystemHandle",
      );
      expect(section).toContain("useSystem(MovementSystem())");
      expect(section).not.toContain("plugins: GwenPlugin[]");
      expect(section).not.toMatch(/useSystem\(\[/);
    }
  });

  it("api core order: FR has no engineContext section", () => {
    const fr = read(API_FR).split(/\r?\n/);
    expect(headings(API_FR).filter((title) => title.includes("engineContext"))).toEqual([]);
    expect(fr.filter((text) => /^##\s+Contexte\s*$/.test(text))).toEqual([]);
  });
});
