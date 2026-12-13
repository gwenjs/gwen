import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The two files that hold the numeric serializer and the descriptors.
const FILES = ["packages/core/src/schema.ts", "packages/schema/src/component-types.ts"];

// The words are split so that this file holds none of the patterns it looks for.
const AT = "@";
const DIRECTIVES = ["ts-expect-error", "ts-ignore", "ts-nocheck"].map((name) => AT + name);
const ANY = "an" + "y";
const UNKNOWN = "un" + "known";
// A `!` after one of these starts an expression: it is the prefix operator.
const KEYWORDS_BEFORE_EXPRESSION = new Set([
  "return",
  "typeof",
  "in",
  "of",
  "case",
  "throw",
  "else",
  "yield",
  "await",
  "void",
  "delete",
  "new",
  "instanceof",
  "do",
]);

const isIdentStart = (c) => /[A-Za-z_$]/.test(c);
const isIdentPart = (c) => /[A-Za-z0-9_$]/.test(c);

/**
 * Splits TypeScript source into tokens. Comments, strings, template text and
 * regex literals never reach the token list; comments are returned apart.
 * It is not a parser: it needs to know only identifiers and punctuation.
 */
export function tokenize(source) {
  const tokens = [];
  const comments = [];
  // One entry per open `${`: the brace depth at which the template text resumes.
  const templates = [];
  let depth = 0;
  let line = 1;
  let i = 0;
  const last = () => tokens[tokens.length - 1];
  const regexAllowed = () => {
    const prev = last();
    if (prev === undefined) return true;
    if (prev.kind === "ident") return KEYWORDS_BEFORE_EXPRESSION.has(prev.text);
    if (prev.kind === "number" || prev.kind === "string") return false;
    return ![")", "]", "}"].includes(prev.text);
  };
  const readTemplateText = () => {
    // i is just after a backtick or a closing `}` of `${...}`.
    while (i < source.length) {
      const c = source[i];
      if (c === "\n") line += 1;
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "`") {
        i += 1;
        return;
      }
      if (c === "$" && source[i + 1] === "{") {
        i += 2;
        templates.push(depth);
        depth += 1;
        return;
      }
      i += 1;
    }
  };
  while (i < source.length) {
    const c = source[i];
    if (c === "\n") {
      line += 1;
      i += 1;
    } else if (/\s/.test(c)) {
      i += 1;
    } else if (c === "/" && source[i + 1] === "/") {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      comments.push({ text: source.slice(i, stop), line });
      i = stop;
    } else if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      const text = source.slice(i, stop);
      comments.push({ text, line });
      line += text.split("\n").length - 1;
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < source.length && source[j] !== c) j += source[j] === "\\" ? 2 : 1;
      tokens.push({ kind: "string", text: source.slice(i, j + 1), line });
      i = j + 1;
    } else if (c === "`") {
      i += 1;
      readTemplateText();
      tokens.push({ kind: "string", text: "`", line });
    } else if (c === "}" && templates.length > 0 && templates[templates.length - 1] === depth - 1) {
      templates.pop();
      depth -= 1;
      i += 1;
      readTemplateText();
      tokens.push({ kind: "string", text: "`", line });
    } else if (c === "/" && regexAllowed()) {
      let j = i + 1;
      let inClass = false;
      while (j < source.length && (inClass || source[j] !== "/")) {
        if (source[j] === "\\") j += 1;
        else if (source[j] === "[") inClass = true;
        else if (source[j] === "]") inClass = false;
        j += 1;
      }
      j += 1;
      while (j < source.length && isIdentPart(source[j])) j += 1;
      tokens.push({ kind: "string", text: "/re/", line });
      i = j;
    } else if (isIdentStart(c)) {
      let j = i + 1;
      while (j < source.length && isIdentPart(source[j])) j += 1;
      tokens.push({ kind: "ident", text: source.slice(i, j), line });
      i = j;
    } else if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < source.length && /[0-9A-Za-z_.]/.test(source[j])) j += 1;
      tokens.push({ kind: "number", text: source.slice(i, j), line });
      i = j;
    } else {
      if (c === "{") depth += 1;
      if (c === "}") depth -= 1;
      tokens.push({ kind: "punct", text: c, line });
      i += 1;
    }
  }
  return { tokens, comments };
}

/** The unsafe constructs of one source text, as `{ rule, line }` rows. */
export function findViolations(source) {
  const { tokens, comments } = tokenize(source);
  const found = [];
  // true for a `{` opened by `import` / `export`: `as` there renames, it casts nothing.
  const braces = [];
  for (let n = 0; n < tokens.length; n += 1) {
    const token = tokens[n];
    const prev = tokens[n - 1];
    const next = tokens[n + 1];
    if (token.text === "{") {
      const head = prev?.text === "type" ? tokens[n - 2] : prev;
      braces.push(head?.text === "import" || head?.text === "export");
    } else if (token.text === "}") {
      braces.pop();
    } else if (token.kind === "ident" && token.text === "as") {
      const renames = braces[braces.length - 1] === true || prev?.text === "*";
      if (!renames && next?.text !== "const") found.push({ rule: "cast", line: token.line });
    } else if (token.kind === "ident" && token.text === "Reflect" && prev?.text !== ".") {
      found.push({ rule: "Reflect", line: token.line });
    } else if (token.kind === "ident" && token.text === "any") {
      found.push({ rule: "any", line: token.line });
    } else if (token.text === "!" && next?.text !== "=") {
      const afterValue =
        prev?.kind === "ident"
          ? !KEYWORDS_BEFORE_EXPRESSION.has(prev.text)
          : prev?.text === ")" || prev?.text === "]";
      if (afterValue) found.push({ rule: "non-null", line: token.line });
    }
  }
  for (const comment of comments) {
    for (const directive of DIRECTIVES) {
      if (comment.text.includes(directive)) found.push({ rule: "directive", line: comment.line });
    }
  }
  return found;
}

/** The scan sees every unsafe construct and none of the safe ones: it cannot pass on nothing. */
function checkTheScan() {
  const unsafe = [
    ["cast", "const a = b as number;"],
    ["cast", `const a = b as ${UNKNOWN} as number;`, 2],
    ["Reflect", "Reflect.get(view, name);"],
    ["any", `const a: ${ANY} = 1;`],
    ["non-null", "const a = map.get(key)!;"],
    ["non-null", "const a = list[0]!.x;"],
    ["directive", `// ${DIRECTIVES[0]} nope\nconst a: number = 'x';`],
    ["directive", `/* ${DIRECTIVES[1]} */ foo();`],
  ];
  for (const [rule, source, count = 1] of unsafe) {
    assert.deepEqual(
      findViolations(source).map((row) => row.rule),
      Array.from({ length: count }, () => rule),
      source,
    );
  }
  const safe = [
    "const a = ['x'] as const;",
    "import { a as b } from './c';",
    "import type { a as b } from './c';",
    "export { a as b } from './c';",
    "import * as ns from './c';",
    "if (a !== b || c != d) run();",
    "const ok = !flag && !(a || b);",
    "return !value;",
    `const s = 'a as b, ${ANY}, Reflect, x!';`,
    "const t = `a as b ${one} " + ANY + " Reflect ${two}!`;",
    "const r = /^[gs]et!any$/;",
    `// as ${ANY} Reflect x!\nconst a = 1;`,
    `/* as ${ANY} Reflect x! */ const a = 1;`,
    "const x = obj.Reflect;",
    "const total = a / b / c;",
  ];
  for (const source of safe) {
    assert.deepEqual(findViolations(source), [], source);
  }
}

test("schema files hold no cast, Reflect, any-type, non-null or directive", () => {
  checkTheScan();
  for (const file of FILES) {
    const rows = findViolations(readFileSync(path.join(root, file), "utf8"));
    assert.deepEqual(
      rows,
      [],
      `${file}: ${rows.map((row) => `${row.rule}@${row.line}`).join(" ")}`,
    );
  }
});
