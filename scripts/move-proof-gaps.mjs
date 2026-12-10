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
 *   normalize: (text: string) => string,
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
      const statement =
        h.statementAt(rows, start, "export") ?? h.statementAt(rows, start, "import");
      if (
        statement !== null &&
        statement.shell.length === 2 &&
        statement.shell[1].line === tail.line
      )
        return statement.rows.flatMap((row) => row.names);
    }
    return null;
  }

  // The rows a statement is read from at the old path: its added rows and its context rows, by
  // line, as copies (`src` is the row), so that a statement kept in part as context reads as one,
  // and a row already glue (a path swap) reads as part of it. A context row is never counted.
  function withContext(added, context) {
    const rows = [...added, ...context].map((line) => ({
      ...line,
      used: line.kind === "glue" ? false : line.used,
      src: line,
    }));
    return rows.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
  }

  // The statements of the base file `file`, read from its removed and context rows by old line.
  // A twin of a row is that row: removed, or context (it has an `oldLine`).
  function baseStatements(removed, context, file, word) {
    const rows = [...removed, ...context]
      .filter((row) => row.file === file)
      .map((row) => ({ text: row.text, file, line: row.oldLine ?? row.line, used: false, src: row }))
      .sort((a, b) => a.line - b.line);
    return rows.flatMap((_, start) => {
      const statement = h.statementAt(rows, start, word);
      return statement !== null && statement.shell.length === 2 ? [statement] : [];
    });
  }
  const rowsOf = (item) => [item.shell[0], ...item.rows.map((row) => row.line), item.shell[1]];
  const isContext = (twin) => twin.oldLine !== undefined;

  // A re-export or import statement that moved whole from `old` into another file: its tail is a moved
  // row of `old` and its text equals, row by row and in that order, a base statement of `old`
  // whose old tail was removed. Each row takes the base row at its place: a removed row (a
  // row that held another equal removed row hands it back) or a context row of the shim hunk,
  // once. A repeated line, such as the names of a second block, pairs inside its own block.
  function acceptContextTwins(added, removed, context) {
    const bases = new Map();
    const released = [];
    for (const [file, word] of [...new Set(added.map((line) => line.file))].flatMap((name) => [
      [name, "export"],
      [name, "import"],
    ])) {
      const view = added
        .filter((line) => line.file === file)
        .map((line) => ({ ...line, used: false, src: line }));
      view.forEach((_, index) => {
        const statement = h.statementAt(view, index, word);
        if (statement === null || statement.shell.length !== 2) return;
        const tail = statement.shell[1].src;
        if (tail.kind !== "moved" || tail.match === null || tail.match.file === file) return;
        const old = tail.match.file;
        const key = `${old}\0${word}`;
        if (!bases.has(key)) bases.set(key, baseStatements(removed, context, old, word));
        const home = textOf(statement);
        const same = (base) => textOf(base).every((text, i) => text === home[i]);
        const fits = (base) => {
          const twins = rowsOf(base).map((row) => row.src);
          const last = twins[twins.length - 1];
          const held = (line) => line.used && line.kind !== "moved";
          return (
            same(base) &&
            twins.length === home.length &&
            !isContext(last) &&
            twins.every((twin) => !twin.claimed) &&
            rowsOf(statement).every((line) => !held(line.src))
          );
        };
        const base = bases.get(key).find(fits);
        if (base === undefined) return;
        rowsOf(statement).forEach((row, i) => {
          const line = row.src;
          const twin = rowsOf(base)[i].src;
          twin.claimed = true;
          if (line.match === twin) return;
          if (line.used && line.match !== null && !isContext(line.match)) {
            line.match.used = false;
            released.push(line.match);
          }
          const other = isContext(twin) ? null : added.find((item) => item.match === twin);
          if (other !== undefined && other !== null) {
            other.used = false;
            other.kind = "";
            other.match = null;
          }
          line.used = true;
          line.kind = "moved";
          line.match = isContext(twin) ? { ...twin, line: twin.oldLine, used: true } : twin;
          if (!isContext(twin)) twin.used = true;
        });
      });
    }
    // A line that handed its twin back takes one of the rows handed back, if an equal one is free.
    for (const line of added) {
      if (line.used || line.text.trim() === "") continue;
      const hit = released.find(
        (old) => !old.used && h.normalize(old.text) === h.normalize(line.text),
      );
      if (hit === undefined) continue;
      hit.used = true;
      line.used = true;
      line.kind = "moved";
      line.match = hit;
    }
  }

  return { baseNames, withContext, acceptContextTwins };
}
