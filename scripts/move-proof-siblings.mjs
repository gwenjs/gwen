/**
 * Kinds 1 and 2 of the move proof. Neither rule reads `baseText`: production paths and test
 * paths are judged alike. `move-proof.mjs` calls them after the twin and visibility loops.
 *
 * Kind 1, a sibling import. In a created TypeScript file C, one statement `import [type] {names}
 * from "<path>";`, on one line or on consecutive lines, is glue. All of these must hold:
 * - `<path>` is relative and resolves to a file D that the diff creates, D is not C;
 * - C and D both receive from one former file F (each holds a moved line whose twin left F);
 * - each name is the declared name of a moved line of D whose twin left F;
 * - no name has an alias (an aliased name is never a declared name), no inline `type` word.
 * A declaration that gains `export` in D is not a moved line: the import of it fails too.
 *
 * Kind 2, a side-effect import. In a TypeScript file F, a former file of the diff, one added
 * `import "<path>";` is glue. All of these must hold:
 * - `<path>` is relative and resolves to a file D of the diff, D is not F;
 * - D holds a moved `declare module "<name>" {` line whose twin left F;
 * - one import per target D.
 * `moved` counts no line of these rules. Each statement is used once.
 */
import { declaredName, markGlue, specifierFiles, tsFile } from "./move-proof-syntax.mjs";

const SIDE_EFFECT = /^import\s+(["'])([^"']+)\1\s*;?$/;
const DECLARE_MODULE = /^declare\s+module\s+["'][^"']+["']\s*\{$/;

const gives = (line, home, former) =>
  line.kind === "moved" && line.file === home && line.match !== null && line.match.file === former;
const formersOf = (added, file) => [
  ...new Set(
    added.filter((line) => line.kind === "moved" && line.file === file).map((l) => l.match.file),
  ),
];
const linesOf = (statement) => [...statement.shell, ...statement.rows.map((row) => row.line)];
// An inline `type` word, read in the braces of a line or on a name row.
const inlineType = (text) =>
  (text.match(/\{([^{}]*)\}/)?.[1] ?? text)
    .split(",")
    .some((item) => /^type\s+\w/.test(item.trim()));

/** Kind 1. `read` is `statementAt` of `move-proof-imports.mjs`. */
export function acceptSiblingImports(added, created, read) {
  added.forEach((head, index) => {
    if (head.used || head.text.trim() === "" || !created.has(head.file) || !tsFile(head.file)) {
      return;
    }
    const statement = read(added, index, "import");
    if (statement === null) return;
    const names = statement.rows.flatMap((row) => row.names);
    if (linesOf(statement).some((line) => inlineType(line.text))) return;
    const targets = specifierFiles(head.file, statement.spec).filter(
      (file) => file !== head.file && created.has(file),
    );
    const fed = formersOf(added, head.file);
    const held = (target) =>
      formersOf(added, target).some(
        (former) =>
          fed.includes(former) &&
          names.every((name) =>
            added.some((line) => gives(line, target, former) && declaredName(line.text) === name),
          ),
      );
    if (targets.some(held)) for (const line of linesOf(statement)) markGlue(line);
  });
}

/** Kind 2. */
export function acceptSideEffectImports(added) {
  const taken = new Set();
  for (const line of added) {
    if (line.used || !tsFile(line.file)) continue;
    const spec = line.text.trim().match(SIDE_EFFECT)?.[2];
    if (spec === undefined) continue;
    const target = specifierFiles(line.file, spec).find(
      (file) =>
        file !== line.file &&
        added.some((item) => gives(item, file, line.file) && DECLARE_MODULE.test(item.text.trim())),
    );
    if (target === undefined || taken.has(target)) continue;
    taken.add(target);
    markGlue(line);
  }
}
