import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  missingNames,
  parseList,
  parseSnapshot,
  specifierOf,
  type ListKind,
  type NeighbourList,
  type Snapshot,
} from "../src/neighbour-lists.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const REPOS = [
  "input",
  "renderer-html",
  "camera2D",
  "camera3D",
  "renderer-three",
  "assets",
  "audio",
  "inspector",
];
/** The eight neighbours of the hook-only cut (ci.yml), spelled out: they do not follow REPOS. */
const EIGHT = [
  "input",
  "renderer-html",
  "camera2D",
  "camera3D",
  "renderer-three",
  "assets",
  "audio",
  "inspector",
];
/** The commit of `integration/hooks` and the `git grep -n @gwenjs/core` count of the four lists of part 2. */
const PART2: readonly { repo: string; commit: string; hits: number }[] = [
  { repo: "camera2D", commit: "6c7623fcbcb55cc4555b9dc7513ef0cce055395b", hits: 67 },
  { repo: "camera3D", commit: "279dd522a9e249e32ea9e4f34bb30280aee3c7bd", hits: 71 },
  { repo: "renderer-three", commit: "ab8c7cf8df4b50331656f501786a7cfe0efc24a6", hits: 58 },
  { repo: "assets", commit: "c82f488a9592a20b531ad5bd2fe2bc7104a9d255", hits: 49 },
];
const LISTS = "packages/docs-check/tests/fixtures/neighbours";
const SNAPSHOT = "packages/core/public-api.snap.json";
const SCHEMA = "packages/schema/src/index.ts";
const TABLE = "packages/vite/src/pipeline/engine-entries.ts";
/** The config-shape rows of PR #1060: the repo, its file and the lines that must be listed. */
const SHAPES: readonly { repo: string; file: string; lines: readonly number[] }[] = [
  { repo: "renderer-html", file: "tests/support/host.ts", lines: [42] },
  { repo: "inspector", file: "tests/panel.test.ts", lines: [288, 314, 340] },
  { repo: "camera3D", file: "tests/camera-faces-target.test.ts", lines: [39] },
  { repo: "renderer-three", file: "tests/support/host.ts", lines: [80, 98] },
];

function read(file: string): string {
  expect(existsSync(path.join(root, file)), `${file} exists`).toBe(true);
  return readFileSync(path.join(root, file), "utf8");
}

function listOf(repo: string): NeighbourList {
  const { list, problems } = parseList(repo, read(`${LISTS}/${repo}.tsv`));
  expect(problems, `${repo}.tsv is well formed`).toEqual([]);
  return list;
}

function snapshotOf(): Snapshot {
  const snapshot = parseSnapshot(read(SNAPSHOT));
  expect(snapshot, `${SNAPSHOT} has values and types per subpath`).not.toBeNull();
  return snapshot ?? {};
}

/**
 * The names that `packages/schema/src/index.ts` exports, read from its `export { ... } from`
 * and its `export * as <Name> from`.
 */
function schemaNames(): Set<string> {
  const names = new Set<string>();
  for (const hit of read(SCHEMA).matchAll(/export\s+\*\s+as\s+([\w$]+)\s+from/g)) {
    if (hit[1]) names.add(hit[1]);
  }
  for (const block of read(SCHEMA).matchAll(/export\s+(?:type\s+)?\{([^}]*)\}\s*from/g)) {
    for (const part of (block[1] ?? "").split(",")) {
      const name = part
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/)
        .pop();
      if (name) names.add(name);
    }
  }
  return names;
}

/** The `#gwen/<x>` id of each core specifier, from ENGINE_ENTRY_ROWS. */
function entryIds(): Map<string, string> {
  const ids = new Map<string, string>();
  for (const row of read(TABLE).matchAll(/id:\s*"([^"]+)",\s*target:\s*"([^"]+)"/g)) {
    ids.set(row[2] ?? "", row[1] ?? "");
  }
  return ids;
}

/** The names of a one-line `import { a, type B } from "@gwenjs/core..."`, or null. */
function importedOn(text: string): { name: string; kind: ListKind }[] | null {
  const match = /^import\s+(type\s+)?\{(.*)\}\s+from\s+["']@gwenjs\/core[^"']*["']/.exec(text);
  if (!match) return null;
  return (match[2] ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => {
      const kind: ListKind = match[1] || part.startsWith("type ") ? "type" : "value";
      const name = part.replace(/^type\s+/, "").split(/\s+as\s+/)[0] ?? "";
      return { name, kind };
    });
}

/** Mirror of the snapshot with `name` taken out of every subpath. */
function without(snapshot: Snapshot, name: string): Snapshot {
  return Object.fromEntries(
    Object.entries(snapshot).map(([subpath, section]) => [
      subpath,
      {
        values: section.values.filter((item) => item !== name),
        types: section.types.filter((item) => item !== name),
      },
    ]),
  );
}

describe("neighbour import lists", () => {
  it("each neighbour has a list at a recorded commit", () => {
    for (const repo of REPOS) {
      const file = `${LISTS}/${repo}.tsv`;
      const first = read(file).split("\n")[0] ?? "";
      expect(first, `${file} line 1`).toMatch(new RegExp(`^# ${repo} [0-9a-f]{40} [0-9]+$`));
      expect(listOf(repo).hits, `${repo} has hits`).toBeGreaterThan(0);
    }
  });

  it("the eight neighbours each have a list", () => {
    for (const repo of EIGHT) {
      const file = `${LISTS}/${repo}.tsv`;
      const first = read(file).split("\n")[0] ?? "";
      expect(first, `${file} line 1`).toMatch(new RegExp(`^# ${repo} [0-9a-f]{40} [0-9]+$`));
    }
    expect([...REPOS].sort(), "REPOS is the set of the eight neighbours").toEqual(
      [...EIGHT].sort(),
    );
  });

  it("the four new lists record their commit and hit count", () => {
    for (const { repo, commit, hits } of PART2) {
      const file = `${LISTS}/${repo}.tsv`;
      expect(read(file).split("\n")[0], `${file} line 1`).toBe(`# ${repo} ${commit} ${hits}`);
      const list = listOf(repo);
      expect(list.commit, `${repo} commit`).toBe(commit);
      expect(list.hits, `${repo} hits`).toBe(hits);
      expect(list.lines.length, `${repo} lists one line per hit`).toBe(hits);
    }
  });

  it("the new lists hold their config-shape rows", () => {
    const shapes = (repo: string, file: string): number[] =>
      listOf(repo)
        .shapes.filter((shape) => shape.file === file)
        .map((shape) => shape.line);
    expect(shapes("camera3D", "tests/camera-faces-target.test.ts")).toEqual([39]);
    expect(shapes("renderer-three", "tests/support/host.ts")).toEqual([80, 98]);
    expect(listOf("camera2D").shapes, "camera2D has no config-shape row").toEqual([]);
    expect(listOf("assets").shapes, "assets has no config-shape row").toEqual([]);
  });

  it("a multi-line import lists every name of its block", () => {
    const block = (repo: string, file: string, line: number, names: readonly string[]): void => {
      const hit = listOf(repo).lines.find((item) => item.file === file && item.line === line);
      expect(hit, `${repo} ${file}:${line} is a hit`).toBeDefined();
      expect(hit?.text, `${repo} ${file}:${line} is the "} from" line`).toMatch(/^\}\s+from\s/);
      expect(
        hit?.entries.map((entry) => `${entry.name}|${entry.kind}|${entry.replacement}`),
        `${repo} ${file}:${line} lists its block`,
      ).toEqual(names.map((name) => `${name}|value|#gwen/actor`));
    };
    block("camera3D", "tests/support/pooled-targets.ts", 10, [
      "defineActor",
      "defineActorPool",
      "definePrefab",
      "useActorPool",
      "useEntityId",
      "useTransform3D",
    ]);
    block("renderer-three", "tests/support/actors.ts", 7, [
      "defineActor",
      "definePrefab",
      "useActor",
      "useTransform",
      "useTransform3D",
    ]);
    // A block is never kept as `*`: that stays for text, a namespace or a mock.
    for (const repo of EIGHT) {
      for (const hit of listOf(repo).lines.filter((item) => item.text.startsWith("}"))) {
        expect(
          hit.entries.map((entry) => entry.name),
          `${repo} ${hit.file}:${hit.line} is not kept as *`,
        ).not.toContain("*");
      }
    }
  });

  it("every entry is complete and unique", () => {
    for (const repo of REPOS) {
      const seen = new Set<string>();
      for (const hit of listOf(repo).lines) {
        expect(hit.entries.length, `${repo} ${hit.file}:${hit.line} has an entry`).toBeGreaterThan(
          0,
        );
        for (const entry of hit.entries) {
          const key = `${repo} ${hit.file}:${hit.line} ${entry.name}`;
          expect(seen.has(key), `${key} is listed once`).toBe(false);
          seen.add(key);
          expect(entry.replacement.trim(), `${key} has a replacement`).not.toBe("");
        }
        // A one-line import lists exactly the names it imports, with their kind.
        const imported = hit.file.endsWith(".md") ? null : importedOn(hit.text);
        if (imported) {
          expect(
            hit.entries.map((entry) => `${entry.name}|${entry.kind}`),
            `${repo} ${hit.file}:${hit.line} lists the names of its import`,
          ).toEqual(imported.map((item) => `${item.name}|${item.kind}`));
        }
      }
    }
  });

  it("each list line is a captured hit and the count matches", () => {
    for (const repo of REPOS) {
      const list = listOf(repo);
      expect(list.lines.length, `${repo}: hit lines match the count of line 1`).toBe(list.hits);
      const places = new Set<string>();
      for (const hit of list.lines) {
        const place = `${hit.file}:${hit.line}`;
        expect(places.has(place), `${repo} ${place} is listed once`).toBe(false);
        places.add(place);
        const specifier = specifierOf(hit.text);
        expect(specifier, `${repo} ${place} holds @gwenjs/core`).not.toBeNull();
        for (const entry of hit.entries) {
          if (entry.name === "*") {
            expect(entry.kind, `${repo} ${place} * is a value`).toBe("value");
            expect(entry.replacement, `${repo} ${place} * keeps with a reason`).toMatch(
              /^keep: \S/,
            );
          } else {
            expect(
              hit.text.includes(`"${specifier}"`) || hit.text.includes(`'${specifier}'`),
              `${repo} ${place}: the specifier ${specifier} of ${entry.name} is quoted in the text`,
            ).toBe(true);
          }
        }
        if (hit.file.endsWith("package.json")) {
          expect(
            hit.entries.map((entry) => entry.replacement).join(" "),
            `${repo} ${place} names the CORE_RANGE peer or the pinned dev dependency`,
          ).toMatch(/CORE_RANGE peer|pinned dev/);
        }
      }
      // The config-shape rows sit apart from the hits and are not counted in them.
      for (const shape of list.shapes) {
        const place = `${shape.file}:${shape.line}`;
        expect(places.has(place), `${repo} ${place} is a config-shape row, not a hit`).toBe(false);
        expect(shape.found.trim(), `${repo} ${place} says what it found`).not.toBe("");
        expect(shape.replacement.trim(), `${repo} ${place} has a replacement`).not.toBe("");
      }
    }
    for (const { repo, file, lines } of SHAPES) {
      expect(
        listOf(repo)
          .shapes.filter((shape) => shape.file === file)
          .map((shape) => shape.line),
        `${repo} lists the config-shape rows of ${file}`,
      ).toEqual(lines);
    }
  });

  it("replacements follow the rule", () => {
    const schema = schemaNames();
    const ids = entryIds();
    for (const repo of REPOS) {
      for (const hit of listOf(repo).lines) {
        const specifier = specifierOf(hit.text) ?? "";
        for (const entry of hit.entries) {
          const where = `${repo} ${hit.file}:${hit.line} ${entry.name}`;
          if (entry.name === "*") {
            expect(entry.replacement, `${where} keeps`).toMatch(/^keep: \S/);
          } else if (schema.has(entry.name)) {
            expect(entry.replacement, `${where} comes from schema`).toBe("@gwenjs/schema");
          } else if (entry.name === "GwenLogger" && entry.kind === "type") {
            expect(entry.replacement, `${where} is IGwenLogger`).toBe("IGwenLogger");
          } else if (specifier.endsWith("/testing") || specifier.endsWith("/node")) {
            expect(entry.replacement, `${where} keeps ${specifier}`).toMatch(/^keep: \S/);
          } else {
            expect(ids.has(specifier), `${where}: ${specifier} is a row of the entry table`).toBe(
              true,
            );
            expect(entry.replacement, `${where} comes from its entry`).toBe(ids.get(specifier));
          }
          expect(entry.replacement, `${where} has no separator in it`).not.toMatch(/[;|\t]/);
        }
      }
    }
  });

  it("every listed name is in the core snapshot", () => {
    const lists = REPOS.map(listOf);
    expect(missingNames(lists, snapshotOf())).toEqual([]);
    const names = lists.flatMap((list) =>
      list.lines.flatMap((hit) => hit.entries.filter((entry) => entry.name !== "*")),
    );
    expect(names.length, "the lists name core exports").toBeGreaterThan(0);
  });

  it("a name dropped from a snapshot copy is reported", () => {
    const small: NeighbourList = {
      repo: "demo",
      commit: "0".repeat(40),
      hits: 2,
      shapes: [],
      lines: [
        {
          file: "src/a.ts",
          line: 1,
          text: 'import { useEngine } from "@gwenjs/core";',
          entries: [{ name: "useEngine", kind: "value", replacement: "#gwen/core" }],
        },
        {
          file: "src/b.ts",
          line: 1,
          text: 'import type { Handle } from "@gwenjs/core/actor";',
          entries: [{ name: "Handle", kind: "type", replacement: "#gwen/actor" }],
        },
      ],
    };
    const snapshot: Snapshot = {
      ".": { values: ["useEngine"], types: [] },
      "./actor": { values: [], types: ["Handle"] },
    };
    expect(missingNames([small], snapshot)).toEqual([]);
    expect(missingNames([small], without(snapshot, "useEngine"))).toEqual([
      "@gwenjs/core#useEngine",
    ]);
    expect(missingNames([small], without(snapshot, "Handle"))).toEqual([
      "@gwenjs/core/actor#Handle",
    ]);

    // The same on the real lists: drop one listed name from a copy, the check names it.
    const lists = REPOS.map(listOf);
    const real = snapshotOf();
    const first = lists
      .flatMap((list) => list.lines)
      .flatMap((hit) => hit.entries.map((entry) => ({ hit, entry })))
      .find(({ entry }) => entry.name !== "*");
    expect(first, "a list names a core export").toBeDefined();
    if (!first) return;
    const specifier = specifierOf(first.hit.text) ?? "";
    expect(missingNames(lists, without(real, first.entry.name))).toContain(
      `${specifier}#${first.entry.name}`,
    );
  });

  it("parseSnapshot checks every section", () => {
    const good = { "./a": { values: ["x"], types: ["T"] } };
    expect(parseSnapshot(JSON.stringify(good))).toEqual(good);
    expect(parseSnapshot('{"./a": null}')).toBeNull();
    expect(parseSnapshot('{"./a": {"values": [1], "types": []}}')).toBeNull();
    expect(parseSnapshot('{"./a": {"values": []}}')).toBeNull();
    expect(parseSnapshot("[]")).toEqual({});
    expect(parseSnapshot("7")).toBeNull();
  });
});
