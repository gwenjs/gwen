/**
 * Reads the neighbour import lists (`tests/fixtures/neighbours/<repo>.tsv`) and checks them
 * against the core snapshot.
 *
 * A list file is:
 * - line 1: `# <repo> <40-hex commit> <hits>`;
 * - a hit line: `path:line:text<TAB>name|kind|replacement;...`. The text is the line of
 *   `git grep -n @gwenjs/core <commit>`. A reason holds no `;`, `|` or TAB;
 * - a config-shape row: `~ path:line<TAB>found<TAB>replacement`.
 */

export type ListKind = "type" | "value";

export interface ListEntry {
  readonly name: string;
  readonly kind: ListKind;
  readonly replacement: string;
}

export interface HitLine {
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly entries: readonly ListEntry[];
}

export interface ShapeRow {
  readonly file: string;
  readonly line: number;
  readonly found: string;
  readonly replacement: string;
}

export interface NeighbourList {
  readonly repo: string;
  readonly commit: string;
  readonly hits: number;
  readonly lines: readonly HitLine[];
  readonly shapes: readonly ShapeRow[];
}

export interface ParsedList {
  readonly list: NeighbourList;
  /** What the parser could not read, one message per bad line. Empty for a well-formed file. */
  readonly problems: readonly string[];
}

export interface SnapshotSection {
  readonly values: readonly string[];
  readonly types: readonly string[];
}

/** `public-api.snap.json`: subpath (`.`, `./actor`, ...) to its public names. */
export type Snapshot = Readonly<Record<string, SnapshotSection>>;

const CORE = "@gwenjs/core";
const SPECIFIER = /@gwenjs\/core(?:\/[A-Za-z0-9_\-/]+)?/;
const HEADER = /^# (\S+) ([0-9a-f]{40}) (\d+)$/;

/** The `@gwenjs/core...` text of a hit line, or null when it holds none. */
export function specifierOf(text: string): string | null {
  return SPECIFIER.exec(text)?.[0] ?? null;
}

/** The snapshot key of a specifier: `.` for the root, `./actor` for `@gwenjs/core/actor`. */
export function subpathOf(specifier: string): string {
  return `.${specifier.slice(CORE.length)}`;
}

function parseEntry(raw: string): ListEntry | null {
  const parts = raw.split("|");
  const [name, kind, replacement] = parts;
  if (parts.length !== 3 || !name || !replacement) return null;
  if (kind !== "type" && kind !== "value") return null;
  return { name, kind, replacement };
}

/** Parse the text of one list file. Never throws: a bad line goes to `problems`. */
export function parseList(repo: string, text: string): ParsedList {
  const problems: string[] = [];
  const rows = text.split("\n");
  if (rows.at(-1) === "") rows.pop();
  const header = HEADER.exec(rows[0] ?? "");
  if (!header || header[1] !== repo)
    problems.push(`${repo}: line 1 is not "# ${repo} <commit> <hits>"`);
  const lines: HitLine[] = [];
  const shapes: ShapeRow[] = [];
  rows.slice(1).forEach((row, index) => {
    const where = `${repo}.tsv:${index + 2}`;
    if (row.startsWith("~ ")) {
      const fields = row.split("\t");
      const at = /^~ ([^:\t]+):(\d+)$/.exec(fields[0] ?? "");
      const [, found, replacement] = fields;
      if (fields.length !== 3 || !at || !found || !replacement) {
        problems.push(`${where}: a "~" row is "~ path:line<TAB>found<TAB>replacement"`);
        return;
      }
      shapes.push({ file: at[1] ?? "", line: Number(at[2]), found, replacement });
      return;
    }
    const tab = row.indexOf("\t");
    const left = /^([^:\t]+):(\d+):(.*)$/.exec(tab === -1 ? "" : row.slice(0, tab));
    if (!left) {
      problems.push(`${where}: a hit line is "path:line:text<TAB>entries"`);
      return;
    }
    const entries: ListEntry[] = [];
    for (const raw of row.slice(tab + 1).split(";")) {
      const entry = parseEntry(raw);
      if (entry) entries.push(entry);
      else problems.push(`${where}: bad entry "${raw}", expected name|type-or-value|replacement`);
    }
    lines.push({ file: left[1] ?? "", line: Number(left[2]), text: left[3] ?? "", entries });
  });
  const list: NeighbourList = {
    repo,
    commit: header?.[2] ?? "",
    hits: Number(header?.[3] ?? 0),
    lines,
    shapes,
  };
  return { list, problems };
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Read the JSON of `public-api.snap.json`. Returns null when it has another shape. */
export function parseSnapshot(json: string): Snapshot | null {
  const raw: unknown = JSON.parse(json);
  if (typeof raw !== "object" || raw === null) return null;
  const snapshot: Record<string, SnapshotSection> = {};
  for (const [subpath, section] of Object.entries(raw)) {
    if (typeof section !== "object" || section === null) return null;
    const values: unknown = Reflect.get(section, "values");
    const types: unknown = Reflect.get(section, "types");
    if (!isStringArray(values) || !isStringArray(types)) return null;
    snapshot[subpath] = { values, types };
  }
  return snapshot;
}

/**
 * The names of the lists that the snapshot does not export, as `<specifier>#<name>`, sorted.
 * A value must be in `values`. A type may be in `types` or `values`.
 */
export function missingNames(lists: readonly NeighbourList[], snapshot: Snapshot): string[] {
  const absent = new Set<string>();
  for (const list of lists) {
    for (const hit of list.lines) {
      const specifier = specifierOf(hit.text) ?? "";
      const section = snapshot[subpathOf(specifier)];
      for (const entry of hit.entries) {
        if (entry.name === "*") continue;
        const found =
          section !== undefined &&
          (section.values.includes(entry.name) ||
            (entry.kind === "type" && section.types.includes(entry.name)));
        if (!found) absent.add(`${specifier}#${entry.name}`);
      }
    }
  }
  return [...absent].sort();
}
