/**
 * Gap rules of the move proof, split from `move-proof.mjs`: the re-export statement moved whole
 * while its old path keeps a shim hunk with context rows (`acceptContextTwins`, `withContext`),
 * and the readings of case 6 for `export ... from` rows and for the `} from "<path>"` tail of a
 * multi-line export (`readExportFrom`, `tailOf`, `baseNames`). `createGapRules` gets the helpers
 * of `move-proof.mjs`, which imports this file and not the other way round.
 */

const NAMES = String.raw`\{([^{}]+)\}`;
const FROM = String.raw`\s*from\s+["']([^"']+)["']\s*;?$`;
const EXPORT_FROM = new RegExp(String.raw`^export\s+(?:type\s+)?${NAMES}${FROM}`);
const TAIL = new RegExp(String.raw`^\}${FROM}`);

// The names a case 6 reading compares: `type` modifiers and aliases are not part of the name.
const bare = (part) =>
  part
    .trim()
    .replace(/^type\s+(?=\w)/, "")
    .replace(/\s+as\s+\w+$/, "");

/** The names and the specifier of an `export [type] { .. } from "<spec>"` row, or null. */
export function readExportFrom(text) {
  const found = text.trim().match(EXPORT_FROM);
  if (!found) return null;
  const names = (found[1] ?? "")
    .split(",")
    .map(bare)
    .filter((name) => name !== "");
  return { names, spec: found[2] ?? "" };
}

/** The specifier of a `} from "<spec>"` row, or null. */
export const tailOf = (text) => text.trim().match(TAIL)?.[1] ?? null;

/** The trimmed rows of a statement: its head, its name rows and its tail. */
const textOf = (statement) =>
  [statement.shell[0], ...statement.rows.map((row) => row.line), statement.shell[1]].map((line) =>
    line.text.trim(),
  );

/**
 * @param {{
 *   statementAt: (rows: object[], index: number, word: string) => object | null,
 *   baseLinesOf: (baseText: object | null, file: string) => string[] | null,
 * }} h
 */
export function createGapRules(h) {
  // The names of the base statement of `file` that ends with the row `tail` (a removed
  // `} from "<old>"` row), read from `baseText`, or null: the head may lie outside the hunk.
  function baseNames(baseText, file, tail) {
    const lines = h.baseLinesOf(baseText, file);
    if (lines === null) return null;
    const rows = lines.map((text, index) => ({ text, file, line: index + 1, used: false }));
    for (let start = tail.line - 2; start >= 0; start -= 1) {
      const statement = h.statementAt(rows, start, "export");
      if (
        statement !== null &&
        statement.shell.length === 2 &&
        statement.shell[1].line === tail.line
      )
        return statement.rows.flatMap((row) => row.names);
    }
    return null;
  }

  // The rows of the shim hunks of a file: its added rows and its context rows, by line, so
  // that a statement kept in part as context reads as one. A context row is never counted.
  function withContext(added, context) {
    const rows = [...added, ...context];
    return rows.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
  }

  // The base rows (removed or context) of the hunk of `tail`, by old line.
  const baseRows = (removed, context, tail) =>
    [
      ...removed.filter((row) => row.file === tail.file && row.hunk === tail.hunk),
      ...context.filter((row) => row.file === tail.file && row.hunk === tail.hunk),
    ]
      .map((row) => ({
        text: row.text,
        file: row.file,
        line: row.oldLine ?? row.line,
        used: false,
        src: row,
      }))
      .sort((a, b) => a.line - b.line);

  // The base statement of the removed `tail` row, read from the hunk, or null.
  function hunkStatement(rows, tail) {
    for (let start = 0; start < rows.length; start += 1) {
      const statement = h.statementAt(rows, start, "export");
      if (statement !== null && statement.shell.length === 2 && statement.shell[1].src === tail)
        return statement;
    }
    return null;
  }

  // A statement of a created or edited file that moved whole from `old`: its tail is a moved
  // row paired with the removed old tail, its text equals the base statement of the hunk of
  // that tail, row by row and in that order. A home row with no removed twin whose base row
  // stayed in the hunk as a context row is moved too; each context row serves once.
  function acceptContextTwins(added, removed, context) {
    for (const file of new Set(added.map((line) => line.file))) {
      const view = added
        .filter((line) => line.file === file)
        .map((line) => ({ ...line, used: false, src: line }));
      view.forEach((_, index) => {
        const statement = h.statementAt(view, index, "export");
        if (statement === null || statement.shell.length !== 2) return;
        const tail = statement.shell[1].src;
        if (tail.kind !== "moved" || tail.match === null || tail.match.file === file) return;
        const base = hunkStatement(baseRows(removed, context, tail.match), tail.match);
        if (base === null) return;
        const home = textOf(statement);
        const twins = textOf(base);
        if (home.length !== twins.length || home.some((text, i) => text !== twins[i])) return;
        const rowsOf = (item) => [
          item.shell[0],
          ...item.rows.map((row) => row.line),
          item.shell[1],
        ];
        const pairs = rowsOf(statement).map((line, i) => [line.src, rowsOf(base)[i].src]);
        const fits = pairs.every(([line, twin]) =>
          twin.oldLine === undefined ? line.match === twin : !line.used && !twin.taken,
        );
        if (!fits) return;
        for (const [line, twin] of pairs) {
          if (twin.oldLine === undefined) continue;
          twin.taken = true;
          line.used = true;
          line.kind = "moved";
          line.match = {
            text: twin.text,
            file: twin.file,
            line: twin.oldLine,
            used: true,
            hunk: twin.hunk,
          };
        }
      });
    }
  }

  return { baseNames, withContext, acceptContextTwins };
}
