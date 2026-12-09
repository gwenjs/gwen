/**
 * Kind 4 of the move proof, a joined import: one added one-line statement
 * `import [type] { A, B } from "<new>";` pairs with one removed multi-line statement S of the
 * old file O (`import [type] {`, name rows, `} from "<old>";` on consecutive lines). Every line
 * of S is consumed and the added line is glue. `moved` counts none of them.
 * All of these must hold, else nothing is accepted and each line still fails:
 * - the diff deletes O and creates the file N of the added line, and N holds at least one
 *   moved line whose twin was removed from O;
 * - same names in the same order, same aliases, same `type` word on the statement and on
 *   each name;
 * - `<old>` read from O and `<new>` read from N are the same module: equal text for a package
 *   name, equal resolved path for a relative one.
 * An added statement and a removed statement are used once. The rule reads no `baseText`:
 * production paths and test paths are judged alike. `move-proof.mjs` calls it after the twin loop.
 */
import { markGlue } from "./move-proof-syntax.mjs";
import { specifierFiles } from "./move-proof-syntax.mjs";

const linesOf = (statement) => [...statement.shell, ...statement.rows.map((row) => row.line)];
const head = (statement) => statement.shell[0] ?? statement.rows[0].line;
const bindings = (statement) => statement.rows.flatMap((row) => row.names);
const inner = (text) => text.match(/\{([^{}]*)\}/)?.[1] ?? text;

// `statementAt` drops the `type` word: read it on the statement and on each name.
const typeWord = (statement) => /^import\s+type\b/.test(head(statement).text.trim());
const nameTypes = (statement) =>
  statement.rows.flatMap((row) =>
    inner(row.line.text)
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item !== "")
      .map((item) => /^type\s/.test(item)),
  );

/**
 * The removed multi-line import statements: `{ file, statement }`, `statement` as
 * `statementAt` gives it (`read(lines, index, "import")`). A statement with a used line is not read.
 */
export function removedStatements(removed, read) {
  return removed.flatMap((line, index) => {
    const statement = line.used ? null : read(removed, index, "import");
    return statement !== null && statement.shell.length === 2
      ? [{ file: line.file, statement }]
      : [];
  });
}

const sameModule = (from, spec, to, other) => {
  const files = specifierFiles(from, spec);
  if (files.length === 0) return spec === other;
  return specifierFiles(to, other).some((file) => files.includes(file));
};
const same = (left, right) =>
  left.length === right.length && left.every((item, i) => item === right[i]);

/** Kind 4: join one removed multi-line import into one added one-line import. */
export function acceptJoinedImports(added, removed, parsed, read) {
  const statements = removedStatements(removed, read);
  const gone = (file) => parsed.touched.includes(file) && !parsed.files.includes(file);
  const fed = (to, from) =>
    added.some(
      (l) => l.file === to && l.kind === "moved" && l.match !== null && l.match.file === from,
    );
  added.forEach((line, index) => {
    if (line.used || line.text.trim() === "") return;
    const joined = read(added, index, "import");
    if (joined === null || joined.shell.length !== 0 || !parsed.created.has(line.file)) return;
    const hit = statements.find(
      ({ file, statement }) =>
        !head(statement).used &&
        gone(file) &&
        fed(line.file, file) &&
        same(bindings(statement), bindings(joined)) &&
        typeWord(statement) === typeWord(joined) &&
        same(nameTypes(statement), nameTypes(joined)) &&
        sameModule(file, statement.spec, line.file, joined.spec),
    );
    if (hit === undefined) return;
    for (const old of linesOf(hit.statement)) old.used = true;
    markGlue(line);
  });
}
