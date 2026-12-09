/**
 * Import rules of the move proof: the statement reader of re-exports and imports,
 * case 9 (the `"<path>",` line of the cast exemption list) and case 10 (the imports
 * of a split TypeScript file). `createImportRules` gets the helpers of
 * `move-proof.mjs`, which imports this file and not the other way round.
 */
import { isProductionPath } from "./move-proof-paths.mjs";

const CAST_LIST = "scripts/oxlint/cast-exemptions.json";
const BOUNDARY = "// boundary:";
const CAST_PATH = /^"([^"]+)",$/;
const FROM = String.raw`\s*from\s+["']([^"']+)["']\s*;?$`;
const STAR = new RegExp(String.raw`^export\s+\*${FROM}`);
const CLOSE = new RegExp(String.raw`^\}${FROM}`);
const ONE = {
  export: new RegExp(String.raw`^export\s+(?:type\s+)?\{([^{}]*)\}${FROM}`),
  import: new RegExp(String.raw`^import\s+(?:type\s+)?\{([^{}]*)\}${FROM}`),
};
const OPEN = { export: /^export\s+(?:type\s+)?\{$/, import: /^import\s+(?:type\s+)?\{$/ };
const NAME = String.raw`[A-Za-z_]\w*`;
const ITEM = {
  export: new RegExp(`^${NAME}$`),
  import: new RegExp(String.raw`^(?:type\s+)?${NAME}(?:\s+as\s+${NAME})?$`),
};

// The bindings of a name list (`a, b as c, type d`) in `word` mode, or null. An import
// binding is `a` or `a as c`, without its `type`; a re-export holds plain names only.
function listOf(text, word) {
  const items = text.split(",").map((part) => part.trim());
  if (items.length === 0 || /^\s*,|,\s*,/.test(text)) return null;
  const names = items.filter((part) => part !== "");
  if (names.length === 0 || !names.every((name) => ITEM[word].test(name))) return null;
  return names.map((name) =>
    name
      .replace(/^type\s+(?=\w)/, "")
      .split(/\s+as\s+/)
      .join(" as "),
  );
}

// The statement of `word` (`export` or `import`) that starts at `added[index]`, on one line
// or on consecutive added lines: its path, its `shell` lines (open and close, or the
// `export *` line) and its `rows` (a line and the bindings it holds), or null.
function statementAt(added, index, word) {
  const head = added[index];
  const text = head.text.trim();
  const star = word === "export" ? text.match(STAR) : null;
  if (star) return { spec: star[1] ?? "", star: true, shell: [head], rows: [] };
  const one = text.match(ONE[word]);
  if (one) {
    const names = listOf(one[1] ?? "", word);
    return names === null
      ? null
      : { spec: one[2] ?? "", star: false, shell: [], rows: [{ line: head, names }] };
  }
  if (!OPEN[word].test(text)) return null;
  const rows = [];
  let prev = head;
  for (const line of added.slice(index + 1)) {
    const item = line.text.trim();
    if (line.used || line.file !== head.file || line.line !== prev.line + 1) return null;
    const close = item.match(CLOSE);
    if (close)
      return rows.length === 0
        ? null
        : { spec: close[1] ?? "", star: false, shell: [head, line], rows };
    const names = listOf(item, word);
    if (names === null) return null;
    rows.push({ line, names });
    prev = line;
  }
  return null;
}

const pathOf = (line) =>
  line.file === CAST_LIST ? (line.text.trim().match(CAST_PATH)?.[1] ?? null) : null;

/**
 * @param {{
 *   specifierFiles: (file: string, spec: string) => string[],
 *   tsFile: (file: string) => boolean,
 *   declaredName: (text: string) => string | null,
 *   markGlue: (line: object) => void,
 *   baseLinesOf: (baseText: object | null, file: string) => string[] | null,
 * }} h
 */
export function createImportRules(h) {
  const moves = (added) =>
    added.filter(
      (line) => line.kind === "moved" && line.match !== null && line.match.file !== line.file,
    );
  const glue = (statement) => {
    for (const line of [...statement.shell, ...statement.rows.map((row) => row.line)])
      h.markGlue(line);
  };
  const bindings = (statement) => statement.rows.flatMap((row) => row.names);

  // Case 9: an added `"<path>",` of a file that receives a moved `// boundary:` line, once; a
  // removed one when the file is deleted or every `// boundary:` line of its base moved out.
  function acceptCastPaths(added, removed, parsed, baseText) {
    const received = moves(added).filter((line) => line.text.includes(BOUNDARY));
    const seen = new Set();
    for (const line of added) {
      const path = line.used ? null : pathOf(line);
      if (path === null || seen.has(path) || !received.some((item) => item.file === path)) continue;
      seen.add(path);
      h.markGlue(line);
    }
    for (const old of removed) {
      const path = old.used ? null : pathOf(old);
      if (path === null) continue;
      const gone = parsed.touched.includes(path) && !parsed.files.includes(path);
      const out = removed.filter(
        (item) => item.file === path && received.some((line) => line.match === item),
      );
      const base = h.baseLinesOf(baseText, path);
      const left = base === null ? 0 : base.filter((text) => text.includes(BOUNDARY)).length;
      if (gone || (out.length > 0 && out.length === left)) old.used = true;
    }
  }

  const sameModule = (from, spec, other, otherSpec) => {
    const files = h.specifierFiles(from, spec);
    if (files.length === 0) return spec === otherSpec;
    return h.specifierFiles(other, otherSpec).some((file) => files.includes(file));
  };
  const importsOf = (file, lines) => {
    const rows = lines.map((text, index) => ({ text, file, line: index + 1, used: false }));
    return rows.flatMap((_, index) => statementAt(rows, index, "import") ?? []);
  };

  // Case 10 (a): an import of a created file whose former file, in `baseText`, imports each
  // name from the same module, or which names the path of the former file.
  function acceptCreatedImports(added, created, baseText) {
    for (const dest of created) {
      if (!h.tsFile(dest) || !isProductionPath(dest)) continue;
      const lines = added.filter((line) => line.file === dest);
      const from = new Set(moves(lines).map((line) => line.match.file));
      const formers = [...from].flatMap((file) => {
        const base = h.baseLinesOf(baseText, file);
        return base === null ? [] : [{ file, imports: importsOf(file, base) }];
      });
      lines.forEach((head, index) => {
        const statement = head.used ? null : statementAt(lines, index, "import");
        if (statement === null) return;
        const names = bindings(statement);
        const held = (former) =>
          h.specifierFiles(dest, statement.spec).includes(former.file) ||
          names.every((name) =>
            former.imports.some(
              (item) =>
                bindings(item).includes(name) &&
                sameModule(dest, statement.spec, former.file, item.spec),
            ),
          );
        if (formers.some(held)) glue(statement);
      });
    }
  }

  // Case 10 (b): an import of names that moved out of its file, from the file that declares them.
  function acceptSourceImports(added) {
    const homes = new Map();
    for (const line of moves(added)) {
      const name = h.declaredName(line.text);
      if (name !== null)
        homes.set(name, [...(homes.get(name) ?? []), { home: line.file, from: line.match.file }]);
    }
    added.forEach((head, index) => {
      if (head.used || !h.tsFile(head.file) || !isProductionPath(head.file)) return;
      const statement = statementAt(added, index, "import");
      if (statement === null) return;
      const reached = h.specifierFiles(head.file, statement.spec);
      const moved = (name) =>
        (homes.get(name.split(" as ")[0]) ?? []).some(
          (item) => item.from === head.file && reached.includes(item.home),
        );
      if (bindings(statement).every(moved)) glue(statement);
    });
  }

  return {
    statementAt,
    accept(added, removed, created, parsed, baseText) {
      acceptCastPaths(added, removed, parsed, baseText);
      acceptCreatedImports(added, created, baseText);
      acceptSourceImports(added);
    },
  };
}
