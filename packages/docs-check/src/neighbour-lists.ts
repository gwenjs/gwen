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

/** Stub: reads no list. */
export function parseList(repo: string, _text: string): ParsedList {
  return { list: { repo, commit: "", hits: 0, lines: [], shapes: [] }, problems: [] };
}

/** Stub: reads no snapshot. */
export function parseSnapshot(_json: string): Snapshot | null {
  return null;
}

/** Stub: names nothing. */
export function missingNames(_lists: readonly NeighbourList[], _snapshot: Snapshot): string[] {
  return [];
}
